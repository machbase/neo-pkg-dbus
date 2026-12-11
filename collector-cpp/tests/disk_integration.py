"""Run against an isolated Neo 8.5 instance. Owns T4_DBUS_TEST_ in that instance.

Usage: python3 disk_integration.py --root /absolute/private/test-dir --http-port 19564 --native-port 19566
No server process or existing package configuration is modified by this tool.
"""
import argparse
import json
import os
import re
from pathlib import Path
import socket
import shlex
import subprocess
import time
import threading
from contextlib import contextmanager


def atomic(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(value))
    tmp.replace(path)


def wait_until(operation, seconds=15):
    end = time.monotonic() + seconds
    while True:
        result = operation()
        if result:
            return result
        if time.monotonic() > end:
            raise AssertionError('condition timed out')
        time.sleep(.05)


@contextmanager
def stalled_database(host):
    """Accept a CLI connection but never answer its handshake; own all sockets."""
    stop = threading.Event()
    peers = []
    with socket.socket() as listener:
        listener.bind((host, 0))
        listener.listen()
        listener.settimeout(.1)
        def accept():
            while not stop.is_set():
                try:
                    peer, _ = listener.accept()
                    peers.append(peer)
                except socket.timeout:
                    pass
        thread = threading.Thread(target=accept)
        thread.start()
        try:
            yield listener.getsockname()[1], peers
        finally:
            stop.set()
            thread.join(timeout=2)
            for peer in peers:
                peer.close()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--root', required=True, type=Path)
    p.add_argument('--http-port', type=int, required=True)
    p.add_argument('--native-port', type=int, required=True)
    p.add_argument('--data', type=Path, required=True)
    p.add_argument('--table', default='T4_DBUS_TEST_')
    p.add_argument('--http-host', default='127.0.0.1')
    p.add_argument('--container')
    p.add_argument('--container-root', type=Path)
    p.add_argument('--container-data', default='/data')
    p.add_argument('--benchmark-seconds', type=int, default=0)
    p.add_argument('--neo-pid', type=int)
    p.add_argument('--binary', type=Path, default=Path(__file__).resolve().parents[1] / 'dist/linux-amd64/neo-dbus-collector-testing')
    args = p.parse_args()
    table = args.table
    assert re.fullmatch(r'[A-Z][A-Z0-9_]*', table)
    root = args.root.resolve()
    assert not root.exists(), 'refuse to reuse another test root'
    root.mkdir(parents=True, mode=0o700)
    cgi = root / 'cgi-bin'
    for name in ['conf.d/job-index', 'conf.d/jobs', 'data']:
        (cgi / name).mkdir(parents=True)
    result = []

    def mapped(path):
        return str(args.container_root / path.relative_to(root)) if args.container else str(path)

    def native_command(*options):
        command = [str(args.binary), '--root', mapped(cgi), *options]
        return ['podman', 'exec', args.container, *command] if args.container else command

    def sql(text):
        body = json.dumps({'q': text}).encode()
        header = ('POST /db/query HTTP/1.0\r\nHost: %s\r\nContent-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n' % (args.http_host, len(body))).encode()
        with socket.create_connection((args.http_host, args.http_port), timeout=10) as s:
            s.sendall(header + body)
            parts = []
            while True:
                data = s.recv(65536)
                if not data:
                    break
                parts.append(data)
        value = json.loads(b''.join(parts).split(b'\r\n\r\n', 1)[1])
        assert value.get('success'), value.get('reason')
        return value.get('data', {}).get('rows', [])

    assert not sql("SELECT NAME FROM M$SYS_TABLES WHERE NAME='%s'" % table), 'isolated test table already exists'
    sql('CREATE TAG TABLE %s (NAME VARCHAR(100) PRIMARY KEY,TIME DATETIME BASETIME,VALUE DOUBLE SUMMARIZED) TAG_PARTITION_COUNT=1' % table)
    atomic(cgi / 'conf.d/go-collector-secrets.json', {'schemaVersion': 1, 'servers': {'localhost': {
        'host': '127.0.0.1', 'port': args.native_port, 'user': 'sys', 'password': 'manager',
        'defaultTable': table, 'valueColumn': 'VALUE', 'stringValueColumn': ''}}})
    os.chmod(cgi / 'conf.d/go-collector-secrets.json', 0o600)
    for name, count, absolute in [('job-a', 4096, False), ('job-b', 16, True)]:
        atomic(cgi / ('conf.d/jobs/%s.json' % name), {
            'schemaVersion': 1, 'revision': 1, 'name': name,
            'schedule': {'intervalMs': 10, 'useAbsoluteTimer': absolute},
            'execution': {'test': True},
            'database': {'server': 'localhost', 'table': table, 'valueColumn': 'VALUE', 'stringValueColumn': ''},
            'methodCalls': [{'id': 'call-1', 'inputs': {'DeviceString': '%MB0', 'DataCount': count},
                'tags': [{'name': '%s-%04d' % (name, n), 'bias': 0, 'multiplier': 1} for n in range(count)]}]})
        atomic(cgi / ('conf.d/job-index/%s.json' % name), {'schemaVersion': 1, 'name': name, 'revision': 1})
    atomic(cgi / 'conf.d/go-collector-active-jobs.json', {'schemaVersion': 1, 'names': []})
    process = None
    log = (root / 'daemon.log').open('w')

    def snapshot():
        try:
            return json.loads((cgi / 'data/go-collector-runtime.json').read_text())
        except (OSError, ValueError):
            return {}

    def control(action, name='job-a'):
        with socket.socket(socket.AF_UNIX) as s:
            s.settimeout(15)
            # The host public path may exceed AF_UNIX's 108-byte limit even
            # though the mounted path used by the daemon is short.
            directory = os.open(cgi / 'data', os.O_RDONLY | os.O_DIRECTORY)
            try:
                s.connect('/proc/self/fd/%d/neo-dbus-collector.sock' % directory)
            finally:
                os.close(directory)
            s.sendall((json.dumps({'action': action, 'name': name}) + '\n').encode())
            data = b''
            while b'\n' not in data:
                part = s.recv(65536)
                assert part, 'control closed without response'
                data += part
            return json.loads(data.split(b'\n', 1)[0])

    def stop_daemon():
        nonlocal process
        if process is not None:
            if args.container and process.poll() is None:
                pid = int((root / 'container.pid').read_text())
                actual = subprocess.check_output(['podman', 'exec', args.container, 'cat', '/proc/%d/cmdline' % pid]).split(b'\0')
                assert str(args.binary).encode() in actual and mapped(cgi).encode() in actual, 'refuse to signal unrelated process'
                subprocess.run(['podman', 'exec', args.container, 'sh', '-c', 'kill -TERM "$1"', 'sh', str(pid)], check=True)
            elif not args.container:
                process.terminate()
            assert process.wait(timeout=20) == 0, 'daemon did not exit cleanly'
            process = None

    def launch(enabled=False, mode='percent', limit=100):
        stop_daemon()
        atomic(cgi / 'conf.d/go-collector.json', {'schemaVersion': 2,
            'logging': {'maxFileBytes': 1048576, 'maxFiles': 2, 'summaryIntervalMs': 60000},
            'writer': {'queueCapacity': 64, 'flushIntervalMs': 250, 'flushMaxRows': 8192},
            'performance': {'enabled': True, 'jobSampleCount': 500, 'writerSummaryIntervalMs': 10000},
            'scheduler': {'mode': 'off'},
            'diskProtection': {'enabled': enabled, 'mode': mode, 'limit': limit, 'server': 'localhost', 'checkIntervalMs': 1000}})
        nonlocal process
        env = os.environ.copy()
        if table != 'T4_DBUS_TEST_':
            env['NEO_DBUS_CPP_REPLAY'] = '1'
        if args.container:
            script = 'echo $$ > %s; exec %s --root %s' % (shlex.quote(mapped(root / 'container.pid')), shlex.quote(str(args.binary)), shlex.quote(mapped(cgi)))
            command = ['podman', 'exec', '-e', 'NEO_DBUS_CPP_REPLAY=1', args.container, 'sh', '-c', script]
        else:
            command = native_command()
        process = subprocess.Popen(command, stdout=log, stderr=log, env=env)
        wait_until(lambda: process.poll() is None and (cgi / 'data/neo-dbus-collector.sock').exists())
        wait_until(lambda: snapshot().get('diskProtection', {}).get('status') != 'checking')

    def running(name='job-a'):
        j = snapshot().get('jobs', {}).get(name, {})
        return j.get('state') == 'running' and j.get('rowsStored', 0) > 0

    def record(case, **details):
        result.append(dict(case=case, **details))
        atomic(root / 'result.json', result)
        print(case, 'PASS', flush=True)

    def count():
        return int(sql('SELECT COUNT(*) FROM %s' % table)[0][0])

    filler = args.data / 'issue35-owned-filler'
    filler_created = False
    try:
        launch()
        assert control('start')['ok']
        wait_until(running)
        assert snapshot()['diskProtection'] == {'enabled': False, 'status': 'disabled'}
        if args.container:
            pid = int((root / 'container.pid').read_text())
            threads = subprocess.check_output(['podman', 'exec', args.container, 'sh', '-c', 'cat /proc/"$1"/task/*/comm', 'sh', str(pid)]).decode().splitlines()
        else:
            threads = [Path(p).read_text().strip() for p in Path('/proc/%d/task' % process.pid).glob('*/comm')]
        assert 'dbus-disk' not in threads, 'disabled protection created a disk worker'
        time.sleep(3)
        assert control('stop')['ok']
        record('disabled_no_worker_and_collection', state=snapshot()['diskProtection'])
        wrong_file = mapped(root / 'not-an-allowed-reply.json')
        invalid = subprocess.run(native_command('--control', 'stop', 'job-a', '--reply-file', wrong_file,
                                 '--request-id', 'request00000001'), stdout=log, stderr=log, timeout=5)
        assert invalid.returncode == 1 and not (root / 'not-an-allowed-reply.json').exists()
        record('native_reply_path_restriction')
        stop_daemon()
        baseline = count()
        # Measure actual Neo data, leave ample headroom, then add an owned,
        # allocated fixture file rather than filling the physical device.
        allocated = int(subprocess.check_output(['du', '-s', '-B1', str(args.data)]).split()[0])
        launch(True, 'bytes', allocated + 64 * 1024 * 1024)
        for name in ['job-a', 'job-b']:
            assert control('start', name)['ok']
            wait_until(lambda: running(name))
        time.sleep(2)
        assert snapshot()['diskProtection']['status'] == 'ok'
        active_file = cgi / 'conf.d/go-collector-active-jobs.json'
        saved_active = active_file.with_suffix('.saved')
        active_file.rename(saved_active)
        active_file.mkdir()  # Inject persistence failure without filling a disk.
        with filler.open('xb') as f:
            filler_created = True
            os.posix_fallocate(f.fileno(), 0, 128 * 1024 * 1024)
        wait_until(lambda: snapshot().get('diskProtection', {}).get('status') == 'blocked')
        final = wait_until(lambda: (lambda s: s if all(s.get('jobs', {}).get(n, {}).get('state') == 'stopped' for n in ['job-a', 'job-b']) else None)(snapshot()))
        assert final['queueDepth'] == 0
        assert active_file.is_dir(), 'fault injection was not active'
        active_file.rmdir()
        saved_active.rename(active_file)
        wait_until(lambda: json.loads(active_file.read_text())['names'] == [])
        record('state_write_failure_cancels_readers_and_retries_persistence')
        for name in ['job-a', 'job-b']:
            assert final['jobs'][name]['stopCode'] == 'DISK_LIMIT_REACHED'
        clients = [subprocess.Popen(native_command('--control', 'start', 'job-a'), stdout=log, stderr=log) for _ in range(8)]
        assert all(p.wait(timeout=20) == 20 for p in clients)
        exit_code = subprocess.run(native_command('--control', 'start', 'job-a'), stdout=log, stderr=log).returncode
        assert exit_code == 20
        time.sleep(1)
        stored = sum(j['rowsStored'] for j in final['jobs'].values())
        actual = wait_until(lambda: count() if count() - baseline == stored else None)
        record('byte_stop_all_queue_drain_concurrent_start', rowsStored=stored, databaseDelta=actual-baseline,
               disk=final['diskProtection'], nativeExit=exit_code)
        filler.unlink()
        filler_created = False
        wait_until(lambda: snapshot()['diskProtection']['status'] == 'ok')
        time.sleep(1)
        assert count() == actual
        # Simulate stale desired-active after a crash interrupted persistence.
        atomic(active_file, {'schemaVersion': 1, 'names': ['job-a', 'job-b']})
        launch(True, 'bytes', allocated + 64 * 1024 * 1024)
        time.sleep(1)
        assert all(j['state'] == 'stopped' for j in snapshot()['jobs'].values()), 'protected Jobs resumed on service restart'
        assert all(j.get('stopCode') for j in snapshot()['jobs'].values()), 'protection stop reason was lost'
        assert json.loads(active_file.read_text())['names'] == []
        assert count() == actual
        assert control('start')['ok']
        wait_until(running)
        record('recovery_is_manual_after_service_restart')
        secret_file = cgi / 'conf.d/go-collector-secrets.json'
        saved_secret = secret_file.read_text()
        atomic(secret_file, {'schemaVersion': 1, 'servers': {}})
        wait_until(lambda: snapshot()['diskProtection']['status'] == 'unavailable')
        wait_until(lambda: snapshot()['jobs']['job-a']['state'] == 'stopped')
        assert control('start').get('code') == 'DISK_MEASUREMENT_FAILED'
        assert subprocess.run(native_command('--control', 'start', 'job-a'), stdout=log, stderr=log).returncode == 21
        record('metadata_discovery_failure_stops_and_refuses_start')
        secret_file.write_text(saved_secret)
        os.chmod(secret_file, 0o600)
        launch(True, 'percent', 100)
        assert control('start')['ok']
        wait_until(running)
        fake_host = args.http_host if args.container else '127.0.0.1'
        with stalled_database(fake_host) as (fake_port, peers):
            bad_secret = json.loads(saved_secret)
            bad_secret['servers']['localhost'].update(host=fake_host, port=fake_port)
            atomic(secret_file, bad_secret)
            began = time.monotonic()
            wait_until(lambda: peers, seconds=5)
            timed_out = wait_until(lambda: (lambda v: v if v.get('status') == 'unavailable' else None)(snapshot().get('diskProtection', {})), seconds=8)
            wait_until(lambda: snapshot()['jobs']['job-a']['state'] == 'stopped')
            elapsed = time.monotonic() - began
            assert elapsed < 8 and 4_500_000 <= timed_out['measurementUs'] < 7_000_000
            record('unresponsive_metadata_handshake_stops_readers', seconds=elapsed, disk=timed_out)
            # Service Stop must cancel a subsequent stalled lookup promptly.
            previous = len(peers)
            wait_until(lambda: len(peers) > previous, seconds=4)
            began = time.monotonic()
            stop_daemon()
            elapsed = time.monotonic() - began
            assert elapsed < 2, elapsed
            record('service_stop_cancels_metadata_helper', seconds=elapsed)
        secret_file.write_text(saved_secret)
        os.chmod(secret_file, 0o600)
        launch(True, 'percent', 100)
        assert control('start')['ok']
        wait_until(running)
        time.sleep(2)
        assert 'dataBytes' not in snapshot()['diskProtection']
        assert control('stop')['ok']
        launch(True, 'percent', 0.000001)
        assert control('start').get('code') == 'DISK_LIMIT_REACHED'
        record('percent_start_and_limit_rejection')
        launch()
        for _ in range(5):
            assert control('start')['ok']
            assert control('stop')['ok']
        record('stop_during_async_preparation')
        if args.benchmark_seconds:
            assert not args.container, 'resource sampling is local-only'
            def cpu(pid):
                fields = Path('/proc/%d/stat' % pid).read_text().rsplit(') ', 1)[1].split()
                return (int(fields[11]) + int(fields[12])) / os.sysconf('SC_CLK_TCK')
            for enabled, mode in [(False, 'percent'), (True, 'percent'), (True, 'bytes')]:
                launch(enabled, mode, 100 if mode == 'percent' else 1e12)
                assert control('start')['ok']
                wait_until(running)
                start = time.monotonic()
                start_cpu = cpu(process.pid)
                neo_cpu = cpu(args.neo_pid) if args.neo_pid else 0
                peak_queue = peak_rss = 0
                scans = {}
                while time.monotonic() - start < args.benchmark_seconds:
                    current = snapshot()
                    peak_queue = max(peak_queue, current.get('queueDepth', 0))
                    stat = Path('/proc/%d/statm' % process.pid).read_text().split()
                    peak_rss = max(peak_rss, int(stat[1]) * os.sysconf('SC_PAGE_SIZE'))
                    disk = current.get('diskProtection', {})
                    if 'checkedAt' in disk:
                        scans[disk['checkedAt']] = disk['measurementUs']
                    time.sleep(.2)
                elapsed = time.monotonic() - start
                collector_cpu = (cpu(process.pid) - start_cpu) / elapsed * 100
                engine_cpu = (cpu(args.neo_pid) - neo_cpu) / elapsed * 100 if args.neo_pid else None
                assert control('stop')['ok']
                final = snapshot()['jobs']['job-a']
                record('resources_' + (mode if enabled else 'disabled'), seconds=elapsed,
                       collectorCpuPercent=collector_cpu, neoCpuPercent=engine_cpu,
                       collectorPeakRssBytes=peak_rss, sampledMaxQueueDepth=peak_queue,
                       overrunCount=final['overrunCount'], queueFullSkipCount=final['queueSkipped'],
                       scanCount=len(scans), scanMaxUs=max(scans.values(), default=None))
    finally:
        stop_daemon()
        if filler_created:
            filler.unlink(missing_ok=True)
        log.close()
        sql('DROP TABLE %s' % table)


if __name__ == '__main__':
    main()
