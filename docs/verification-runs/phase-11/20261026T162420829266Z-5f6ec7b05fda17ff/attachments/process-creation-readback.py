"""Private read-only process-observer adapter; no source or old evidence edits.

The ordinary verifier fails closed when OpenProcess cannot inspect a protected
process reusing an old writer PID. CIM creation time can disprove that OLD
identity. This adapter never treats unavailable/ambiguous state as absence.
"""
import json
import subprocess
from scripts.verification import verify as verifier_module
from scripts.verification.core import EvidenceError
from scripts.verification.processes import writer_is_running as ordinary_writer_is_running

observations = []

def writer_is_running(identity):
    try:
        return ordinary_writer_is_running(identity)
    except EvidenceError as error:
        if str(error) != 'WRITER_PROCESS_STATE_UNAVAILABLE':
            raise
        pid = identity['pid']
        assert type(pid) is int and pid > 0
        expected = int(identity['created'])
        command = (
            "$ErrorActionPreference='Stop'; "
            f"$p11Observed = @(Get-CimInstance Win32_Process -Filter 'ProcessId = {pid}'); "
            "if ($p11Observed.Count -ne 1) { throw 'CIM_IDENTITY_NOT_UNIQUE' }; "
            "$p11Item = $p11Observed[0]; "
            "[pscustomobject]@{pid=$p11Item.ProcessId; name=$p11Item.Name; "
            "created_filetime=$p11Item.CreationDate.ToFileTimeUtc().ToString()} "
            "| ConvertTo-Json -Compress"
        )
        result = subprocess.run(['powershell.exe', '-NoLogo', '-NoProfile', '-NonInteractive',
            '-Command', command], capture_output=True, check=False, timeout=30)
        assert result.returncode == 0, 'CIM_PROCESS_READBACK_FAILED'
        observed = json.loads(result.stdout.decode('utf-8-sig'))
        assert observed['pid'] == pid and observed['created_filetime'].isdigit()
        actual = int(observed['created_filetime'])
        # CIM may truncate sub-microsecond FILETIME precision. Near-equality is
        # deliberately unresolved; it can never prove that the writer stopped.
        assert abs(actual - expected) > 10_000, 'CIM_PROCESS_IDENTITY_AMBIGUOUS'
        observations.append({'expected': identity, 'observed': observed,
            'method': 'Actual read-only Win32_Process creation time after limited-query denial',
            'old_identity_disproved': True, 'process_modified': False})
        return False

def verify(*args, **kwargs):
    original = verifier_module.writer_is_running
    verifier_module.writer_is_running = writer_is_running
    try:
        return verifier_module.verify(*args, **kwargs)
    finally:
        verifier_module.writer_is_running = original
