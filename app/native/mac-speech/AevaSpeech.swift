// Aeva Speech: writes down a recording with the Mac's own speech recognition (Apple's Speech
// framework, the engine behind Dictation), on this Mac only. Aeva (lib/macspeech.js) starts it
// once per recording:
//   open -W -n -g -j -a "Aeva Speech.app" --args <in.wav> <out.json> [locale]
// and reads <out.json>: {"text": "...", "locale": "en-IN"} or {"error": "..."}.
// It is a small app of its own (not a command-line tool) so macOS asks for Speech Recognition
// permission for "Aeva Speech" itself; its Info.plist says why. Built on the user's Mac by
// lib/macspeech.js with Apple's Command Line Tools (swiftc); nothing is downloaded.

import Foundation
import Speech

let args = CommandLine.arguments
guard args.count >= 3 else {
  FileHandle.standardError.write("usage: AevaSpeech <in.wav> <out.json> [locale]\n".data(using: .utf8)!)
  exit(2)
}
let input = URL(fileURLWithPath: args[1])
let output = URL(fileURLWithPath: args[2])
let wanted = args.count > 3 && !args[3].isEmpty ? Locale(identifier: args[3]) : Locale.current

func finish(_ obj: [String: Any]) -> Never {
  if let data = try? JSONSerialization.data(withJSONObject: obj) { try? data.write(to: output, options: .atomic) }
  exit(obj["error"] == nil ? 0 : 1)
}

// Never more than 40 s: the recording is at most 30 s.
DispatchQueue.global().asyncAfter(deadline: .now() + 40) { finish(["error": "the Mac's speech recognition took too long"]) }

var task: SFSpeechRecognitionTask? // kept alive until it ends

SFSpeechRecognizer.requestAuthorization { status in
  guard status == .authorized else {
    finish(["error": "Speech Recognition isn't allowed for Aeva Speech. Allow it in System Settings → Privacy & Security → Speech Recognition."])
  }
  guard let recognizer = SFSpeechRecognizer(locale: wanted) ?? SFSpeechRecognizer() else {
    finish(["error": "the Mac has no speech recognition for \(wanted.identifier)"])
  }
  // On this Mac only: the recording never goes to Apple's servers.
  guard recognizer.supportsOnDeviceRecognition else {
    finish(["error": "the Mac can't recognise \(recognizer.locale.identifier) on the device. Turn on Dictation in System Settings → Keyboard (it downloads the on-device model), or choose another language there."])
  }
  guard recognizer.isAvailable else { finish(["error": "the Mac's speech recognition isn't available right now"]) }
  let request = SFSpeechURLRecognitionRequest(url: input)
  request.requiresOnDeviceRecognition = true
  request.shouldReportPartialResults = false
  if #available(macOS 13, *) { request.addsPunctuation = true }
  task = recognizer.recognitionTask(with: request) { result, error in
    if let result = result, result.isFinal {
      finish(["text": result.bestTranscription.formattedString, "locale": recognizer.locale.identifier])
    } else if let error = error {
      let ns = error as NSError
      // No speech in the recording: an empty result, not an error.
      if ns.domain == "kAFAssistantErrorDomain" && (ns.code == 1110 || ns.code == 203) { finish(["text": "", "locale": recognizer.locale.identifier]) }
      finish(["error": error.localizedDescription])
    }
  }
}

dispatchMain()
