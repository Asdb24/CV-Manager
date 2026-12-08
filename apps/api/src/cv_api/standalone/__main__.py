import os
import sys

from cv_api.standalone.cli import main

code = main()
sys.stdout.flush()
sys.stderr.flush()
# `run` keeps a thread blocked reading its stdin until the end; letting the interpreter tear
# that thread down can crash the process on Windows after everything was already stopped
# and reported. Everything is flushed, so leave without the teardown.
os._exit(code)
