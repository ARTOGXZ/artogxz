'use strict';
// A stand-in for a native module that can't load (as macOS might refuse it): writes a reason to
// stderr and exits, like a failed dlopen.
process.stderr.write('dlopen(sherpa-onnx.node): code signature not valid for use in process (stand-in)\n');
process.exit(1);
