# Aeva

A private AI assistant that lives on a USB drive. Plug the drive into a Mac, Windows PC or Linux computer, start it, and it:

- checks the computer's memory, processor and graphics card,
- picks the largest AI model that runs well there (**Basic**, **Standard** or **Full** mode),
- runs that model on the computer's own processor and graphics chip with [llama.cpp](https://github.com/ggml-org/llama.cpp), fully offline,
- shows a small orb that stays on top of every window and opens into a chat panel.

Nothing is installed on the computer. Settings and logs are stored on the drive; chats, memories and private files go in an encrypted vault on the drive. The AI and its voice run offline. Only the optional weather and location lookup, web searches the AI makes when a question needs them, and Gmail and Google Calendar once you connect them use the internet, and every connection goes through a fixed list of allowed sites (see Security).

## Set up a drive

You need a USB drive with about 20 GB free (64 GB or larger recommended), formatted as **exFAT**, because some models are larger than FAT32's 4 GB file limit.

**On a Mac:** download this project, plug in the drive, open Terminal in the project folder and run:

```bash
bash SETUP-DRIVE-MAC.command
```

**On Windows:** double-click `SETUP-DRIVE-WINDOWS.bat`.

The setup finds the drive, gets Node.js if the computer doesn't have it, and downloads the app, the AI engine for Windows, macOS and Linux, and the models (about 18 GB). Re-running it resumes interrupted downloads and skips finished files. To include the largest model (Gemma 4 26B-A4B, 15 GB), add `--models all`.

Developers can run the builder directly: `npm install` and then `node scripts/make-drive.js <drive-path> --help`. Behind a proxy, set `NODE_USE_ENV_PROXY=1`.

## Use it

| System  | Start it by                                  |
|---------|----------------------------------------------|
| Mac     | double-clicking **Aeva (Mac)**                |
| Windows | double-clicking **Aeva (Windows)**            |
| Linux   | running `bash "Aeva System/launchers/start-linux.sh"` |

Operating systems no longer allow programs to start automatically when a USB drive is plugged in, so one double-click is needed.

- **Ctrl+Shift+Space** (Cmd+Shift+Space on a Mac) shows or hides the assistant. **Esc** shrinks it back to the orb. Switching between the orb and the panel, the page is hidden while the window changes size and shown again once it is drawn at the new size, so neither a blown-up orb nor a squeezed panel flashes (checked in the test machine: every size change happened while the page was hidden; the jump seen on the Mac couldn't be reproduced there, so check it on the Mac).
- **Ctrl+Shift+S** takes a screenshot and asks about it.
- The paperclip attaches images, videos, audio clips and text or code files. You can also paste or drag them in.
- **Alt+Space** (Option+Space on a Mac) is push-to-talk, from any app: press it, ask, and the question is sent when you stop talking (or press it again). The microphone button does the same. A question can be up to 30 s.
- The screen icon in the header shows what was detected and lets you pick another model.

### Start screen (widgets)

Before a chat starts, the window shows the date, a large clock and tiles in the style of Apple's widgets. From the top, all visible without scrolling:

- **Calendar:** today's date and the next two events still to come (Google Calendar, read when the start screen opens, at most every 5 minutes). Click to ask about your day. Not connected: a link to Settings → Mail & Calendar.
- **Reminders:** the timers and reminders that are running. **+** adds one (text, day within the next week, time); the circle marks it done and removes it. Timers count down.
- **Quick buttons:** Screen, Voice, Document and Write (only the ones this mode supports).
- **Weather**, small: one line with the temperature, place, conditions, today's high and low, and the next 3 days. Click it to ask about tomorrow. The arrow opens the full tile (and closes it again); the choice is remembered on this computer.
  - **Full tile:** the same plus the low for each day and the chance of rain when it is 20% or more, and **hour by hour** for the rest of today (at least 6 hours, so late evening runs past midnight), with sunrise and sunset in their places. Scroll the hours sideways with a trackpad or the mouse wheel. Times are the location's own.
  - **Mood:** the background follows the weather (its loops are seamless: rain and snow scroll by exactly one repeat of their pattern, and clouds fade out before they start over): a sun glow on clear days; stars and the moon on clear nights (no moon in the small tile); drifting clouds; falling rain; rain with lightning flashes in storms; falling snow; fog drifting past. Dawn and dusk (within 40 minutes of sunrise or sunset) get their own colours with a low sun. A warm glow is added at 30 °C (86 °F) or more, an icy edge at 2 °C (36 °F) or less. With motion off (Settings → Appearance, or the computer's reduce-motion setting while Motion is on Automatic) the scene stands still.
- **Morning summary**, and the vault notice when it's locked.
- The clock, place and weather line under the header is hidden on this screen, since the widgets show the same; it comes back once a chat starts. A heat warning always shows.

### Show me where (pointing)

Take a screenshot (screen button or Ctrl+Shift+S) and ask, for example: *"Where is auto layout?"* or *"How do I add a component in Figma?"*. In Standard and Full mode the model marks each step on your real screen with a pulsing circle and a dot at the exact spot, labelled with the step number and name. The marker is click-through, so you click the spot yourself. It fades after about 14 seconds, and you can click a 📍 marker in the answer to show it again. If a point is under the chat panel, the panel shrinks to the orb.

The model is asked for `<point x="…" y="…">label</point>` on a 0–1000 scale. The parser (`app/renderer/points.js`) also accepts pixel coordinates, fractions and the `{"point": [y, x]}` style, because small models don't always follow the format. How precisely Gemma 4 points on real screens hasn't been measured yet.

### Private vault (password protected)

The **AI Vault** folder on the drive is encrypted. Open it with the lock button in the chat window.

- **What it holds:** your own private files (passports, contracts, statements…), what the AI remembers about you, the notes it saves for you, and your chats.
- **Encryption:** AES-256-GCM with a random data key. The key is stored twice, sealed by your password and by a one-time recovery code (scrypt, N=2^17). File names and folders are encrypted too. Anyone who plugs in the drive sees only `vault.key`, `index.enc` and `items/<random>.pav`.
- **Locking:** after 5, 15, 30 or 60 minutes without use, when the computer locks or sleeps, and when the app quits. **Lock automatically** (vault → Settings, on by default) can be turned off: the vault then stays unlocked until **Lock now** or quitting Aeva, which always locks it. Locking wipes the key from memory, removes the chat from the screen, and deletes any temporary decrypted copies.
- **What the AI can see:** only while the vault is unlocked, and only its memories and notes. It sees one of your own files only if you choose "Ask the AI about this file". While locked, it can't remember or save anything and says so.
- **Opening other file types:** images and text open inside the app. Other files (PDF, Word…) open in another app from a temporary decrypted copy on that computer, which is deleted when the vault locks. Saving a copy is explicit and warns that the copy isn't protected.
- **Password rules** (`app/renderer/pwrules.js`, enforced by the vault itself): at least 10 characters; not a common password, also not with digits or symbols added ("Password2024!"); not a run like "1234567890" or "qwertyuiop", or the same few characters repeated; under 16 characters it mixes two kinds (capitals, digits or symbols). A sentence of 16 characters or more passes as it is. The vault's key file could be copied off the drive and guessed at offline, which is why. A vault made with an older, shorter password still opens; the rules apply when a password is set or changed.
- **If you forget:** the recovery code resets the password. Without both, the data can't be recovered by anyone.
- **Backup:** copy the whole `AI Vault` folder; it stays encrypted.

The AI asks to keep memories by writing `<remember section="…">fact</remember>`, `<forget>…</forget>` and `<save folder="…" title="…">content</save>` in its answer. **Nothing is kept until you press Keep** on the card under the answer ("🧠 Keep this in your vault?", listing each fact and note); **Don't keep** drops them, and they expire after 30 minutes. The answer shows them as "To remember (Keep below)" until then. This is so that a web page, search result, mail or document that slips an instruction to the model can't plant a lasting "fact" that steers later answers. The phone gets the same card. The app then carries them out (`app/lib/memory.js`), at most 5 notes and 10 facts per answer.

### Voice

Answers can be spoken by **Kokoro** (82M, Apache-2.0), a natural-sounding offline voice run by a second llama.cpp process. The default is **Heart**, a female American English voice. Other female voices include Bella, Nicole and Emma (British). Speech starts with the first finished sentence while the answer is still being written. Replies to voice questions are spoken by default, and every answer has a Read aloud button. Kokoro reads English only; other languages, or a drive set up with `--no-voice`, use the computer's built-in voice. Facts the AI remembers or forgets are shown in the chat but not read aloud, and a saved note is only mentioned.

### Talking to Aeva (Settings → Voice)

Voice questions work in every mode with speech-to-text on the drive (in Standard and Full mode the model also hears the recording itself).

- **Push-to-talk:** Alt+Space (Option+Space on a Mac), changeable under Keyboard shortcuts. Recording stops after about 0.9 s of silence. Pressing the mic button (or the key) again sends what you said now; pressed before you have said anything, it stops listening and sends nothing. Esc cancels.
- **What you see while she listens:** the ring around the mic button (and the orb's glow) follows your voice, so you can see that she hears you; it stops pulsing once she has heard speech. While what you said is written down, the button dims and the orb's ring turns.
- **Conversation mode** (on by default): after a spoken answer to a spoken question, Aeva listens for a reply for 7 seconds. If you say nothing, she stops listening. Stopping her voice (the stop button or Esc) ends the conversation: she doesn't listen again. Saying "stop", "never mind", "thanks, that's all" or "bye" ends it too, without an answer. There is no chime between turns (only when you start with the button or the key); the ring on the mic and the orb show that she listens. What she picks up then was not started with a button, so the model is told that and replies `<ignore/>` (nothing shown) to noise, a TV, or someone talking to another person.
- **Telling speech from noise** (`app/renderer/listen.js`): the noise level is the quietest moment of the last 1.5 s, so it follows the room even while someone talks (a fan, a phone microphone turning its gain up in silence); steady noise never counts as speech. While you talk, sound far below your voice counts as quiet (a TV next door doesn't keep the recording going), and a click shorter than 60 ms doesn't restart the pause. The recording also ends when nothing near your own loudness has come for 1.2 s, whatever else is going on: people talking in the background, a TV or traffic are further from the microphone than you, so clearly quieter, but not quiet enough for the pause rule. That time stops during a real quiet pause (300 ms or more), so a softer phrase after a pause isn't cut off; background talk never leaves such a pause. Your loudness isn't learned from your first 0.8 s of speech: after a silence the browser's gain control makes the first words two or three times louder than the rest (measured in the app), and against them the rest of the question looked like background and was cut off. Measured on the 75 real recordings below with backgrounds mixed in (`endbench.js` in the test notes), a recording ended within 2.5 s of the last word: with a TV 15 dB below the voice 67 of 75 (before this fix 7), traffic 15 dB below 70 of 75 (before 24), a ceiling fan, keyboard and a quiet room as before (about 0.9 s after the last word); with a loud start, 7 cut off mid-sentence, as in a quiet room (all 7 are recordings with a real pause of 0.7 to 1.7 s mid-sentence). A TV only 10 dB below your voice still keeps 22 of 75 going (then it ends at 30 s, or press the mic). A loud start that lasts longer than 0.8 s isn't covered. Shortening the pause from 0.9 s to 0.7 s was tried: it answered 0.2 s sooner but cut people off mid-sentence three times as often (17 of 75), so it stays at 0.9 s. A recording with less than a quarter second of speech is never sent. Then, with speech-to-text on, a recording whose words come out empty or as a filler ("you", "hmm", "[BLANK_AUDIO]") isn't sent either. Before this, noise the detector hadn't learned counted as speech, the recording only ended at its 30 s limit and was sent, and in conversation mode that repeated after every answer.
- **Interrupting** (on by default): talking over Aeva while she speaks stops her and records the new question. Pressing push-to-talk does the same. The microphone uses the browser engine's echo cancellation, and the app measures her voice at the output (Kokoro's audio): how much of it leaks back into the microphone is learned while she speaks, and only sound clearly above that counts. Before, the leak was learned only from quiet moments, which through laptop speakers never come, so she could interrupt herself and record her own voice. Tested with recorded levels, not with real speakers yet; with the computer's own voice (no Kokoro) the older method is used. Headphones avoid the question.
  - Her voice dips (to 30 %) as soon as something sounds like you talking over it (100 ms), so you hear that she noticed; it comes back if it was nothing, and she stops at 300 ms. The first 0.7 s of what you said is kept, so your first words aren't lost.
  - The model is told what you heard of the answer before you stopped her ("They heard it up to: … and not the rest"), so it can carry on from there instead of repeating itself or assuming you heard everything.
- **Low latency.** When you stop talking: 0.9 s of pause to be sure you finished (1.2 s with sound in the background), then only your last phrase is written down, then the answer. Her voice starts at the first clause of the answer ("Sure, the weather in Bangalore today is warm") instead of waiting for the whole first sentence. With the accurate speech-to-text the model no longer writes your words out before answering (that held the answer back by about a second). Each spoken question logs its timings in aeva.log (`[voice] after the user stopped talking: recording closed … ms, written down …, sent …, first words …, first sound …`; numbers only), so a slow step on your computer can be found. In the real-app test (stand-in model and voice, so their time is near zero), the first sound came 0.94 to 1.24 s after the last word: 0.9 s of pause, then the last phrase written down in 2 to 700 ms with Parakeet on this server (3 ms with Moonshine tiny, whose phrases were all done by then). With real models add the time the model and Kokoro need for the first words, not measured here; the aeva.log line shows it on your computer. Ending early when the words so far look like a finished sentence was tried: speech-to-text puts a full stop at the end of almost every phrase (82 of 98 phrases in the middle of a question), so it would cut people off; not used.
- **What you said, written down by the model** (Standard and Full mode, with "Write down what I say" on, and only the fast speech-to-text on the drive): the model that answers also hears the recording, and it understands it better than the small speech-to-text model below. It is asked to start its answer with `<heard>the words it heard</heard>`; the app takes that out of the answer (never shown or read aloud, `app/lib/heard.js`) and uses it as the transcript in the chat and for later questions. If the model leaves the tag out, the speech-to-text transcript is kept. Writing the words down first delays the start of the answer by the time the model needs for those words (about a second for a short question; not measured on real hardware). How reliably Gemma 4 writes the tag has not been measured yet.
- **Speech-to-text** (on by default, Settings → Voice → "Write down what I say"): spoken questions are written down offline, in English, run by the same sherpa-onnx runtime as the wake word (`app/lib/stt.js`). Two models; Settings → Voice → Speech-to-text chooses when both are on the drive:
  - **Accurate** (default): **Parakeet TDT 0.6B v2** (NVIDIA, CC-BY-4.0, 661 MB, `models/stt-parakeet`).
  - **Fast**: **Moonshine tiny** (Useful Sensors, MIT, 123 MB, `models/stt`). A drive set up before has only this one; running the drive setup again adds Parakeet (files already there are skipped). `--stt-fast-only` leaves Parakeet out.
  - The chat shows what you said, and later questions keep it. The words are written down **before** the question is sent, so a recording with no words in it, or "stop" / "never mind", is dropped. To keep that quick, each phrase is written down at the first 300 ms pause while you are still talking, so when you stop only the last phrase is left (on the same recordings this cost 0.7 points of accuracy: 30.0 % against 29.3 % words wrong). Speech-to-text loads as soon as she starts listening, not on the first question. Sending first and checking afterwards was tried and dropped: noise briefly appeared as a question and the model started answering it. The written-down words are the question the model gets. With the accurate speech-to-text (Parakeet) that is all it gets: sent the recording alone, Gemma 4 E4B misheard "Eva, open a new chat" (which Parakeet wrote down right) and answered that it couldn't understand the language. With the fast speech-to-text (Moonshine), a model that can hear gets the recording as well and writes down what it heard, to correct the words. With no words (speech-to-text off or failed), a model that can hear gets the recording.
  - **Measured** on real recordings of an Indian-English speaker (75 clips, 3.3 minutes, from the Edinburgh International Accents of English Corpus, conversational speech), and the same clips with fan-like noise added (10 dB below the voice), through this runtime on one thread of a 2.3 GHz Xeon server:

    | Model | Words wrong | With noise | Time per 2.6 s clip |
    |---|---|---|---|
    | Moonshine tiny | 42.4 % | 50.7 % | 0.23 s |
    | Moonshine base | 36.6 % | 39.2 % | 0.6 s |
    | Whisper base.en | 49.3 % | 38.9 % | 1.7 s |
    | Whisper small.en | 27.4 % | 32.6 % | 4.9 s |
    | **Parakeet TDT 0.6B** | **16.8 %** | **20.7 %** | 0.9 s |

    One speaker, one accent, conversational speech (harder than questions to an assistant): a guide, not a promise. Not measured on a Mac; Apple's chips are usually faster per thread than this server. Earlier, Moonshine tiny made 0.9 % mistakes on clear synthetic voices; real accented speech is far harder. Names still come out wrong often ("Aeva" became "Eva").
- **Tested** (`test/e2e/voice.e2e.js`, the real app with a fake microphone playing a sound file, on Linux): talking over a long answer made her voice dip, stopped her, and the next question told the model what had been heard; room noise with keyboard clicks was never sent and listening stopped by itself; the mic button pressed before speaking stopped listening; stopping her voice didn't start listening again; a real Indian-English question was sent once with only the speech in it, and a follow-up the model ignored left no trace; in Basic mode the question sent was "Because I met with an accident." with Parakeet and "Because I love with an accident." with Moonshine tiny. Unit tests (`test/listen.test.js`) cover the detector with recorded-like levels; the old detector fails five of them (gain-raised noise, hiss, a TV under the voice, clicks, her own voice through speakers). **Not tested:** a real microphone, real speakers for interrupting, a Mac, a phone. The synthetic room noise through the fake microphone did not make the old version send anything either (the browser's noise suppression removed most of it), so the exact "sends every 30 seconds" was not reproduced end to end; it was reproduced in the detector's unit tests.
  - In this sandbox, 4.4 s of speech took 1.5 to 1.9 s to write down. Quiet at the start and end is cut first: the model returned nothing for a recording that began with 1.5 s of silence.
- **Short spoken answers** (on by default): a spoken question gets one to three short sentences made to be heard (no lists, tables or links), at most 400 tokens, so the voice starts and finishes sooner. Asking for detail or steps still gets them. A chosen template sets its own length instead.
- **Wake word "Aeva"** (on by default; drives that had it off get it turned on once): say "Aeva" or "Hey Aeva" and your question. On a computer with no microphone, Settings → Voice says so instead of showing a message every time. A small keyword spotter (sherpa-onnx, Apache-2.0, a 3.3M-parameter model trained on 10,000 hours of English) runs offline and only gets sound while the microphone hears something. The microphone stays on while this is turned on (a Mac shows its orange dot), and nothing leaves the computer.
  - Measured on test sentences from five synthetic Piper voices, the spotter alone heard the wake phrase 27 times out of 35, and fired by mistake on 10 of 50 ordinary sentences, on words like "available", "evaluate", "average" and "vague". So a detection is only a first step: the clip goes to the model with a note to answer `<ignore/>` if nobody was talking to Aeva, and then nothing is shown or said. How well that works with real voices and rooms is not measured yet.
  - The sensitivity setting trades missed names against mistaken ones (Fewer mistakes, Balanced, Hears more).
  - The detector used about 6% of one processor core while sound was present (measured in the build machine's sandbox). In a quiet room it does almost nothing.
  - The model files (5 MB) are in `app/lib/vendor/kws`; the runtime (sherpa-onnx's WebAssembly build, 16 MB) is downloaded by the setup into `models/wake` (`--no-wake` skips it).

### Doing things on the computer (Settings → Answers)

Aeva can carry out a fixed list of actions when you ask (on by default). The model writes a tag such as `<do action="timer" minutes="10"/>`; the app (`app/lib/actions.js`) carries it out **as soon as it is written** and shows it with ✓ or ✗. If one fails, the reason is shown under the answer and spoken.

**Asked first:** opening an app, a web page or a file, and running one of your Shortcuts, wait for **Confirm** on a card under the answer ("Open the app “Safari”", "Open https://… in your web browser" with the whole address, "Open “Budget.xlsx” (in Documents)"); Cancel drops it, and after 30 minutes it expires. The checks run first, so a card only appears for something that would work. A spoken answer says "Press Confirm on the screen". This is so that text the model reads (a web page, a search result, a document, a mail) can't open a link carrying your data in its address, a file, or a program by itself.

**Tasks with several steps** ("find my budget file and open it", "open Notes and Safari"): the answer stops at each command, the app carries it out and tells the model the result, and the model writes the next step from that, so a later step can use an earlier one's result and nothing is claimed before it happened. The rules are in the app's code (`app/lib/steps.js`), not left to the model:

- at most **6 commands per answer**; then the model is told to stop and say what was and wasn't done, and any command it still writes is shown as "not done"
- the **same command is never carried out twice** in one answer; asking for it again twice stops the task
- after **3 failed steps** the task stops
- **Stop** (the send button while Aeva works) ends it at once; steps already done stay listed with their results
- calendar changes, opening apps, pages and files, and Shortcuts are only prepared: each still waits for your **Confirm**, and the model is told it isn't done
- a skill you chose with **/** allows only its own commands

Each step costs one more short round of the model (a few seconds on a Mac mini). What can't be ruled out: the model choosing a wrong or unnecessary step within these limits. Tested with the real app and a stand-in model (two steps, find then open, the step limit, a repeating loop, Stop); **not yet with the real Gemma models**.

| Action | Mac | Windows | Linux |
|---|---|---|---|
| Open an app | `open -a` | Start-Process, a Start menu shortcut, or a Store app with that name | `gtk-launch` |
| Open a web page | Aeva's browser pane (Settings → Answers → Open links in Aeva's browser; off: the default browser), http/https only | same | same |
| Find files by name, then open one (after Confirm) | Spotlight (`mdfind`) in the home folder; only results in the allowed folders (below) are used | search of Desktop, Documents, Downloads, Pictures, Music, Videos, OneDrive | `find` in the home folder; allowed folders only |
| Timers and reminders | a sound, a notification and the voice when due; reminders are kept after a restart, timers are not | same | same |
| Music: play, pause, next, previous | Spotify if it is running, otherwise Music (AppleScript) | the media keys (play and pause both toggle) | `playerctl` |
| Volume: level, up, down, mute | exact level | volume keys, 2% per press (levels are approximate; mute toggles) | `pactl` |
| Switch to an open app | `open -a` brings it to the front | AppActivate by window title, else it is started | `gtk-launch` |
| Run one of your Shortcuts | `shortcuts run`, only names from your list (read at start, and again if a name isn't found); the model is told the names | no | no |
| Copy text to the clipboard | yes (Electron clipboard; up to 5,000 characters) | same | same |
| Wi-Fi on or off | `networksetup -setairportpower` on the Wi-Fi port | no (needs administrator rights) | `nmcli` |
| Dark mode on, off, toggle | System Events (asks once for Automation permission) | the current user's theme registry values | GNOME `gsettings` |
| Take a note by dictation | `Documents/Aeva Notes/<date>.txt`, opened in TextEdit when done (see below) | same, opened in Notepad | same |
| Start a new chat ("new chat", "start over") | the window, once the answer has been spoken: the same as the new-chat button | same | same |
| Lock the screen | `pmset displaysleepnow`: the screen turns off and locks if the Mac asks for the password right away | `LockWorkStation` | `loginctl lock-session` |

- **Email and WhatsApp drafts:** ask "write an email to sam@example.com about Friday's review" or "draft a WhatsApp to +91 98765 43210 saying I'm late", and the answer has a draft card you can edit (renderer/messagetags.js, messages-ui.js). An email: **Send** sends it from your Gmail (after "Send this email…?"; SMTP with the summary's app password), **Open in Gmail** opens Gmail's compose page in Aeva's browser filled in, **Copy**. A WhatsApp message: **Open in WhatsApp** opens WhatsApp Web in Aeva's browser with the number and the text in the chat box, and you press Send there (sign in once with your phone); without a number, WhatsApp opens and the text is copied for you to paste into the chat you pick. Nothing is sent by itself, and the model only uses addresses and numbers you gave. In the morning summary, important mail has **Draft a reply**, which asks Aeva for a reply draft in the chat. Sent emails are listed in Activity. The voice says "The email is drafted below" instead of reading it out.
- **Activity and Undo (Settings → Activity):** everything Aeva did on this computer (from the chat, after a Confirm, in a routine or automation, or a link you clicked), newest first, with ✓ or ✗ and Undo where the opposite is clear: a timer or reminder is cancelled; dark mode, Wi-Fi, mute and play/pause are switched back; volume up/down is reversed; the browser goes back a page; an automation set up from the chat is removed; a device switched on is switched off. Opening an app or a file has no undo. Say or type "undo that" (also "undo", "take that back") to undo the newest one; the answer says what was undone. The last 200 are kept encrypted with the computer's key store (app/lib/activity.js); nothing is kept in Incognito; reading or scrolling a page and file searches aren't listed.
- **Automations (Settings → Automations):** things Aeva does by herself while she is running (app/lib/automations.js, app/lib/automation-runner.js). Three kinds:
  - **Digest:** at a set time and days, what's new on your topics (up to 8, e.g. "3D design, AR/VR, spatial design"): one web search per topic (through Tor when Hide my IP is on) and, if you ask, the newest research papers from arXiv (export.arxiv.org, only the topic words are sent). The local model writes it in sections with numbered sources; you get a notification, the last 30 are kept encrypted and shown under Recent digests, and "Also mail it to me" sends it to your own Gmail.
  - **Scheduled mail:** at a set time and days, the local model writes a mail from your instruction and it is sent from your Gmail (SMTP, smtp.gmail.com with the same app password as the summary) to the addresses you typed, never others. A mail to someone else waits for you the first time: you read it (and can edit it) in Automations and press Send or Don't send; with "Send the next ones by themselves" later ones go without asking. Mail to yourself only is sent straight away. It never includes web content.
  - **Routine:** a phrase ("good morning", said or typed on its own, with or without "Aeva") and/or a time, and steps in your own words ("open Spotify", "set the volume to 30", "make my AR/VR digest"). "Check the steps" shows what each will do (the same decision as for chat questions); only understood steps are saved, and they run as saved, without Confirm, since you set them up. The chat answer lists each step with ✓ or ✗.
  You can also ask in the chat: "Give me a daily digest on AR/VR and spatial design at 8 am on weekdays, with papers" or "Every Monday at 9 mail sam@example.com a reminder about the review": Aeva shows what she'll set up and saves it after Confirm. Automations run once per scheduled day; one started late (Aeva wasn't running at the time) still runs once that day. The list is in data/automations.json (topics, times, phrases, addresses; no passwords); what they produce is encrypted with the computer's key store.
- **Memory across chats:** chats saved in the vault (each one is kept when a new chat starts, with "Keep each chat when I start a new one" on) are searched for each new question: split into exchanges (a question and its answer), compared with the question by meaning (the note-search model) and by shared words, including the chat's title. Up to 3 exchanges, with their date and the chat's title, are added to the question, so "what did we decide about the ARN booking last time?" works. Words like "last time", "earlier" or "we discussed" lower the bar; otherwise only close matches are added. Only the 60 most recent chats are searched; their vectors are kept encrypted in the vault with the note vectors. Not with the vault locked, and not in Incognito.
- **Incognito mode:** say or type "Aeva, incognito mode" (also "go incognito"); "exit incognito mode" (or the Exit button on the grey bar) ends it. The app recognises these phrases itself, so they are never sent to the model or saved (renderer/incognito.js). While it is on: the chat isn't saved or kept in the vault, nothing is remembered (the model is told, and gets no memories), no habits are learned, and sites visited in the browser pane and search hosts aren't written to network.log (refused connections still are). The chat you were in is put aside and comes back when you exit; the incognito chat is dropped. It always starts off after a restart. Not covered: the browser pane keeps its usual sign-ins and cookies, and searches still go out (through Tor when Hide my IP is on).
- **Learning your habits and preferences:** Aeva notes what you ask her to do on this computer (which app, which site, timer lengths, music and volume, devices, Shortcuts, Wi-Fi and dark mode) and when, encrypted in the vault (app/lib/habits.js, `.app/habits.json`). Something asked for three times in 30 days becomes a habit ("opens the app Spotify, usually around 09:00 on weekdays"); up to 8 go into the model's instructions so "the usual", "my music" or "a timer" work, and she may suggest the usual step once when it fits. Never kept: file names, searches, calendar events, page contents or what you type; nothing while the vault is locked or in Incognito. Vault → Settings shows "What Aeva has noticed", with "Forget what Aeva noticed" and a switch, "Learn from how I use Aeva". Preferences: besides facts you ask it to remember, the model now also proposes remembering preferences you show when you correct it (shorter answers, another unit or language, a favourite app); each still waits for your Keep.
- **Task benchmark:** Settings → Check everything includes "Task benchmark (30 tasks)" (app/lib/benchmark.js): the same 30 tasks on the real model every time: 20 decisions (commands, web check or not), 6 "is this talk meant for Aeva?", 2 commands written in an answer, 2 links picked on a page. The line shows the score by kind, the time, and the failed task ids, compared with the last run of the same model ("last run with this model: 24/30, +3"). Each run is kept in data/benchmark.json (last 20; only ids, scores and times). 90 % or more passes, 70-90 % is a warning, under 70 % fails.
- **One decision before each answer:** before answering, the model fills in a fixed form (app/lib/decide.js; the engine only accepts the listed choices): answer directly, check the web first (with the search words), or do a command first (open an app or a site, a timer or reminder, music, volume, a Shortcut, Wi-Fi, dark mode, lock, new chat, dictation, a device). A command chosen there is carried out before the answer, with the usual Confirm rules, and the model only says what happened. So a small model that would write "Opening Spotify." and nothing else can't leave it undone. Asking how to do something is not a command. This one decision replaced the separate web-check decision. Every answer writes a `[timing]` line to aeva.log: how long the reply check, the decision and the search took, and the first word (numbers only). The self-test "Picks the command before answering" scores seven requests on the real model and shows the average time per decision.
- **Check the web first:** the prompt tells the model to search when it isn't sure, but a small model often answers facts from memory anyway. So before an answer, the model is asked one short question in a fixed JSON format: does this need a check on the web, and with which words (app/lib/factcheck.js)? If yes, the search runs first and the answer is written from the results, cited and shown like any other search. Greetings, thanks, commands and questions about an attached file or picture skip it. It costs one short model call (the self-test "Checks facts on the web first" shows how long, and how it decides six sample questions) plus the search. A spoken answer says "Let me check." while it searches. Settings → Answers → "Check the web before answering facts" turns it off.
- **Talk not meant for Aeva:** after an answer Aeva listens about 7 s for a reply, and the wake word listens all the time, so other people talking or a TV can be picked up (on the Mac, a conversation in the next room and the TV were answered three times). Four guards, each enough on its own: (1) a reply much quieter than your last question asked with the button or the wake word (9 dB or more: another room, a TV) is dropped before anything is sent, and the voice chat ends; (2) every reply and every wake-word trigger is first judged by the model in a fixed format, "is this meant for Aeva?", before anything is searched, opened or shown, and when unsure it is not; (3) the model also gets the recording with the words, so it can hear it isn't you; (4) after 4 replies in a row without the button or the wake word she stops listening by herself. A reply or trigger judged not for her leaves no trace and ends the voice chat. Each drop is written to aeva.log (numbers only). The self-test "Ignores talk not meant for Aeva" checks the model's judgement on five samples. Settings → Voice → "Keep listening after each spoken answer" turns off listening for a reply altogether.
- **Yes or no by voice:** when a spoken question leads to something that waits for Confirm, Aeva asks out loud ("Open the app Safari? Say yes or no.") and listens; "yes" / "go ahead" presses Confirm and "no" / "cancel" presses Cancel, and neither is sent as a question. Only for opening apps, pages and files, Shortcuts, devices and adding or moving calendar events (renderer/voiceconfirm.js); clicks and typing on web pages and deleting events still need a press on the screen. A spoken yes is refused while a page in the browser pane is playing sound, which could be the page saying "yes".
- **Aeva and her browser:** the browser commands (open, read, type, select, click, scroll, back) are always offered to the model, not only while the pane is open; opening a page opens the pane. Every answer is told what the pane shows (title and address) and the pages open earlier, so "what's this?", "click the second one" and follow-ups work across the chat, including on pages you went to yourself. A question about the page shown ("summarize this", "click the first video", "add it to the cart", "what am I looking at?") makes the app read the page first, so the model answers from it (app/lib/browserintent.js). "Play X on YouTube", "search Amazon for X", "look up X on Wikipedia" (also Flipkart, Google Maps, GitHub, Reddit, Spotify, Google, DuckDuckGo) make the app open that site's search for your words straight away, without a Confirm (the address is built from your own words), and for "play" the model clicks the best match. Amazon searches go to amazon.in. With the pane closed, nothing about the browser is added to your questions.
- **Aeva sees the page:** after each step in the browser (open, read, click, scroll, back), the model gets the page's text and numbered list as before, plus a screenshot of the page as you see it (JPEG, at most 1024 px wide), when the model can see images (Standard and Full mode). Only the newest screenshot is kept in an answer; older ones are replaced by a line, to save room. After a click it is also told whether the page changed (new address or title) or looks the same ("the click may not have worked: try another number or scroll"). The `[timing]` line in aeva.log counts the screenshots sent. Screenshots are only given to the model on this computer; they aren't saved.
- **Browser tasks without Confirm cards:** well-known sites (Google and Google Maps, YouTube, DuckDuckGo, Wikipedia, Amazon, Flipkart, GitHub, Reddit, Spotify, Gmail and others in app/lib/browserintent.js) open in Aeva's browser straight away, unless the answer already holds private things (a page, the calendar) or the address hides another address ("?url=https://…"); other sites still wait for Confirm. While a page waits for Confirm, nothing else is done in the browser in that answer, and the model is told to stop and say so. Places ("where is…", "directions to…", "give me the location", "show … on the map") are shown in Google Maps in the browser instead of looked up on the web first; "where is my file / the settings button" doesn't count. When the pane is on a site that can be searched by address (Maps, YouTube, Amazon…), the model is told how to search it there. A spoken "Uh yes" / "Um, no" answers a Confirm card (fillers are ignored).
- **Which browser:** web pages always open in Aeva's own browser, unless you name a browser app. "Open Safari", "launch Chrome" or "open YouTube in Safari" use that app (after Confirm; on a Mac the page opens in the app you named). When the model asks for Safari or "the browser" without you naming it (Gemma 4 E4B often does, for any site), Aeva's browser opens instead, straight away. A site you name ("open YouTube") opens at once when the address is just that site's front page (its name, e.g. "youtube" in www.youtube.com, must be what you said); any other address the model picks waits for Confirm. The self-test line "Opens websites in Aeva's browser" checks what the model writes for "Open YouTube."
- **Said but not written:** small models sometimes answer "Opening Safari." without writing the command. When you asked for a command and the answer says it is doing one, but no command was written, the model restates the command it meant in a fixed JSON format and the app carries it out with the usual rules (opening an app still waits for Confirm). Only apps you named, timers, reminders, music, volume, Shortcuts, Wi-Fi, dark mode, locking, dictation, new chat and devices are taken this way; never web addresses, files, browser commands or the clipboard, which a restated answer could make up. Links come only from the conversation (see the browser pane). The self-test shows this as a warning: the model wrote no tag, the fallback still works.
- **Dictation:** say "Aeva, take a note" (or "write down what I say next"). Aeva says "Go ahead.", then writes down everything you say, word for word, into `Documents/Aeva Notes/<date>.txt` on this computer, one file per day, each dictation under its time. The words are written down by the model hearing the recording (in Basic mode, by the speech-to-text model), not by the model's answer, so they are not reworded. Each piece ends at a 1.5 s pause and the next is recorded while it is written down; the words show in the chat as they come. It ends after about 8 s of quiet, when you say "stop" (or "that's all", "stop dictation", "end note"), or with Esc or the mic button; then the note opens (TextEdit, Notepad) and Aeva says "Note saved." "Stop" only counts on its own; "the bus stop" stays in the note. This is the only place Aeva writes outside the drive, and it only adds to those files. The notes are plain text on the computer, not in the encrypted vault. How accurately Gemma writes down long dictation has not been measured.
- **Not possible, and why:** typing into other apps (the text could land in a terminal and run; Aeva copies it instead), brightness (a Mac mini's external display can't be dimmed without extra tools), Bluetooth and Do Not Disturb (macOS has no command for them). Make a Shortcut for Do Not Disturb or Focus, and Aeva can run it.
- Nothing else exists: Aeva can't run other commands, delete or change files (dictation only adds to its own notes), or send anything. Files are opened only from an **allow list** of your own folders: Desktop, Documents, Downloads, Pictures, Music, Movies, Videos, Public, iCloud Drive (Mac) and OneDrive (Windows), after resolving links; never from the rest of the home folder (where settings and keys live, such as `~/.ssh` or `~/Library`), and never a hidden file or folder (a name starting with a dot). Programs and scripts (`.app`, `.exe`, `.command`, `.sh` and similar) are refused. Commands run without a shell; names reach PowerShell through an environment variable, so a name can't become a command.
- The model sees what happened to its actions: the next question starts with a note from the app listing each action as done, failed (with the reason) or waiting for confirmation. Before this, the model only saw its own "Opening …" and could later claim a failed action had worked.
- Actions are only offered on the computer itself, not from a paired phone.
- Calendar changes are actions too, but always wait for Confirm (see Mail & Calendar).
- Reminders are saved encrypted with this computer's keychain (`Aeva System/data/reminders-<computer>.enc`), so they come back after Aeva restarts; one that came due while Aeva was closed shows once as a missed reminder. They belong to the computer they were made on. Timers are lost if Aeva quits. Reminders can be up to 7 days ahead.
- **Mac, music control:** macOS only lets an app control Music or Spotify if its Info.plist says why, and Electron's doesn't. The Mac launcher adds that line when it prepares Aeva on a Mac, and signs the app again on that Mac (ad hoc). The first time, macOS asks whether "Electron" may control Music; the answer can be changed in System Settings → Privacy & Security → Automation. Because the app is signed again, macOS also asks once more for the microphone and screen recording.
- How reliably the model picks the right action has not been measured. The actions themselves were tested on Linux with a stand-in model; the Mac and Windows commands have not been run on those systems yet.

### Templates

Saved prompts you pick for a question: type **/** in the message box, or use the template button next to it, and the chosen one shows as a chip. It applies to the next question, typed or spoken. A template has short instructions, an optional example (what you give it and the answer you want; small models follow an example better than a list of rules), an answer length, and whether to take a screenshot when chosen. Five starter templates are included; **Settings → Templates** adds, edits and deletes them. The template's text goes in front of that one question, so the system prompt stays the same and the engine keeps its cache. Stored in `data/templates.json` on the drive (not encrypted). There is no per-template model choice: changing the model means loading another file from the drive, which takes long enough to cancel out the gain.

### Skills (Settings → Skills)

Instructions Aeva uses **by herself** when a question matches what a skill is for. A template you pick for one question; a skill she picks (and you can also pick one with **/**, where skills are marked "skill"). The answer then shows **🧩 Using skill: …** above it.

- **A skill has** a name, **Use it when** (in your words, for example "when I ask for my plan for the week"), instructions (numbered steps work best with a small model), an optional example, the **computer commands** it uses, and a switch for whether Aeva may pick it by herself.
- **How she picks:** a skill named in the question is used. Otherwise the question is compared with each skill's name and "Use it when": by meaning with the note-search model (nomic-embed-text), or, without it, by at least two shared words. Only what you typed counts, not files or notes the app adds. No skill is picked when a template is chosen, or while you ask her to make a template or skill. **Use skills by themselves** in Settings → Skills turns picking off. The similarity needed (0.65) has **not been measured with the real model and real questions** yet, so a skill can be picked when it shouldn't be, or missed; the instructions tell the model to ignore a skill that doesn't fit, and "Using skill" shows when one was used.
- **Commands:** when you choose a skill with **/**, Aeva can use only its commands; any other is refused and shown as "not allowed in the skill". When she picks it herself, its commands are a guide, not a limit, because the pick can be wrong and without a skill every command is allowed anyway. Commands still need **Computer actions** on, and calendar changes still ask you first.
- Two starter skills: **Explain simply** and **Find and open a file**. Stored in `data/skills.json` on the drive (not encrypted, like templates).

### Aeva makes templates and skills

Ask "make a template for meeting notes", "make a skill for my weekly plan", or "save this as a skill" after a chat. Aeva writes a **draft**, shown under the answer with the name, when it is used, its commands and instructions, and **Save** / **Don't save**. Nothing is saved until you press Save (a draft expires after 30 minutes); then **Edit in Settings** opens it. She can't change or delete existing ones herself. On the phone the same card appears, and Save stores it on the computer.

- How it works: when the question mentions a template or skill, a short note tells the model to write `<new_template …>` or `<new_skill …>` tags; the app checks them with the same rules as the Settings forms (`app/renderer/drafttags.js`, `app/lib/skills.js`).
- **Tested** with the real app, a stand-in model and an emulated iPhone: a skill picked from the question, no skill for an unrelated one, drafts saved and not saved (computer and phone), a chosen skill refusing another command, and picking turned off. **Not tested with the real Gemma models**: how reliably they write the draft tags, and how well picking by meaning works, are unknown until tried on your Mac.

### Long documents

A text file longer than the mode takes at once (about 40,000 characters in Full mode, 12,000 in Standard) is read in parts instead of being cut off (`app/lib/workflows.js`). The model writes short notes for your question from each part, then answers from the notes. The chat shows "Reading … part 3 of 5", and keeps the notes rather than the whole file, so follow-up questions stay quick. Up to 300,000 characters are read; how long that takes depends on the computer and hasn't been measured on real hardware. When the computer is hot it pauses between parts.

**PDF and Word files** (`app/renderer/docs.js`) are attached like text files: their text is read in the app, page by page for PDFs (pdf.js 6.4.299, Mozilla, Apache-2.0, in `app/renderer/vendor/pdfjs`), and long ones go through the same reading in parts. Not read: scanned PDFs (pictures of pages; there is no text recognition), password-protected PDFs, and old `.doc` files. Aeva says which of these it is.

### Finding notes by meaning

Notes in the vault were found only when they shared words with the question. A small embedding model (**nomic-embed-text v1.5**, Apache-2.0, 146 MB, run by a third llama-server with `--embedding`) now also finds them by meaning: "how do I make that citrus spaghetti" finds the note "Lemon pasta". The note vectors are stored in the vault (encrypted) and wiped from memory when it locks. Without the model (`--no-embed`) or if it fails, notes are found by words as before.

- The cut-off (cosine similarity 0.6) comes from a small test with this model in ONNX form: 7 questions about 7 notes. Every right note scored 0.636 to 0.751; unrelated pairs mostly scored below 0.55, with two at 0.625 and 0.641. A small sample, so expect some misses and extras.
- The model is mainly English; questions in other languages are matched less well.

### Computer actions: broken tags

If the model writes an action tag the app can't use (a misspelt action, a missing name, an empty timer), it is not dropped silently: the model is asked once to restate it with `response_format` set to a JSON schema, which llama-server turns into a grammar, so the reply can only be one of the known actions with valid values, or "none".

### Temperature protection

Aeva checks the computer's temperature while it works:

| Signal | Where |
|---|---|
| System thermal state (nominal → critical) | macOS |
| CPU speed limit (falls when the system slows the CPU to cool it) | macOS, Windows |
| Thermal zone sensors | Windows (when the computer offers them to normal apps) |
| Processor and graphics sensors | Linux (`/sys/class/hwmon`, `/sys/class/thermal`) |
| Graphics card temperature | NVIDIA, via `nvidia-smi` |

- **Warm:** 5-second breaks between answers.
- **Hot:** 20-second breaks, answers 40% shorter, no "think longer". After 3 minutes, a lighter model is used until restart.
- **Too hot:** the answer stops, both models unload, and the app waits. It resumes by itself once the computer has stayed cool.

**Keep it cool** (Settings → This device, off by default) lowers the load before the computer gets warm:

- The engine runs with a third of the processor threads (at least 2) and smaller batches (`-t`, `-tb`, `-b 256`, `-ub 128`). On a Mac the model runs on the GPU (Metal), so this mostly eases the reading of questions, images and audio; the work per word written stays the same.
- At least 5 s between answers, also while the computer is cool.
- The automatic model choice skips the 12B and 26B models (about three times the work per word of E4B). A model chosen in Settings is still used, the uncensored 12B included.
- The morning summary takes a 10 s break between model requests.
- Turning it on or off reloads the model. How much cooler and slower it makes a Mac has not been measured.

Levels rise at once and fall only after 45 s of cooler readings. A chip next to the clock shows Warm, Hot or Too hot, and Settings → This device shows the readings. Computers also protect themselves (throttling, then shutdown); this adds an earlier, gentler step.

### Design

The UI follows Apple's conventions:
- **Colors and type:** system colors, light and dark mode.
- **Settings:** grouped lists with icons, each topic on its own page.
- **Text box:** the microphone turns into the send button as you type.
- **Notifications:** short banners instead of system messages in the chat.
- **Under each answer** (shown on hover): **Waited** is the time from sending the question to the first word; **tokens/s** is how fast the answer was written after that. Hovering over "Waited" shows how many tokens the model read first (its instructions, notes and the chat) and how long that took, from llama-server's own timings. The first message of a new chat waits longest, because the model reads its instructions then; later messages reuse them.

Animation depends on the device. Full mode gets spring animations, the glowing orb and message entrances; Standard gets short fades; Basic gets none, which keeps weak devices fast. Change it in Settings → Appearance. The computer's "reduce motion" setting is respected.

### Time, location and weather

Every question carries a short note with the local time from the computer and, when internet use is on, the approximate location and the forecast for today and the next 3 days. The clock, location and current weather also show under the header.

- **Location:** detected from the internet address (city level) via get.geojs.io, falling back to ipapi.co. You can set a city in Settings instead (needed while Hide my IP is on). The city search (Open-Meteo) only knows official names, so well-known former names are also searched as the official one and listed first: "Bangalore" finds Bengaluru, "Bombay" Mumbai, "Madras" Chennai, "Calcutta" Kolkata, and about 25 more (`CITY_ALIASES` in `app/lib/live.js`). After you pick a city its weather is fetched at once, even if another update was running.
- **Weather:** from Open-Meteo, a free service with no account, refreshed every 30 minutes. When offline, the last weather is used for up to 12 hours, marked as old. Questions never wait for the weather; it updates in the background.
- **Privacy:** only the approximate location goes to these services. Chats never leave the computer (web search, below, sends only its search words). Turn off "Use the internet for weather and location" in Settings to stay fully offline; the clock still works.

### Phone & iPad

**Tables and math symbols** (phone and computer): words in a table stay whole and a wide table scrolls sideways (before, the phone squeezed columns until words broke letter by letter). Math notation the model writes for simple symbols (`$\rightarrow$`, `$\times$`, `25$^\circ$C`, `$x^2$`) is shown as plain characters (→, ×, 25°C, x²), by `app/renderer/mathsymbols.js`; prices like "$5 and $10", real formulas and code are left as written. Checked in Chromium at phone width; not yet on an iPhone.

Use Aeva from a phone or iPad on the same Wi-Fi. The model keeps running on the computer, so answers are as good and as fast as on the computer, and nothing is installed on the phone.

1. On the computer: Settings → **Phone & iPad** → turn on **Use Aeva from my phone or iPad**. If the computer asks whether Aeva may accept incoming connections, choose **Allow**.
2. Scan the QR code with the phone's camera and tap the link. Or open the address shown (for example `http://192.168.1.20:8765`) in Safari or Chrome and type the 8-character code.
3. Optional: in Safari, Share → **Add to Home Screen**, to open Aeva like an app. The page gives iOS a full-square 180 px icon (iOS rounds the corners) and Android a web app manifest with normal and maskable icons.

On the phone you can chat, send photos (in Standard and Full mode), hear answers in the same voice, read the morning summary (sunrise button), and use web search, your preferences and, while the vault is unlocked on the computer, your memories. Chats from the phone are kept only in that browser tab. Also on the phone and iPad:

- **Ask by voice** (microphone button): speak, and recording stops by itself after a short pause (or tap again). The answer is read aloud and kept short, as on the computer ("Short spoken answers"). Tap the microphone while Aeva is speaking to interrupt her.
- **Voice chat** (wave button at the top): Aeva listens again after each spoken answer, so you can keep talking hands-free. It ends with **End**, when nothing is said for 8 seconds, or when you leave the page (phones stop the microphone then).
- Both need an **https** address and **Settings → Voice → Write down what I say** on the computer. Phone browsers allow the microphone only on https pages: the Tailscale address with HTTPS certificates turned on. On an http address the microphone button says this and how to fix it.
- **Change the model** (⋯ → Model): lists the models on the drive, as Settings → This device does on the computer, with "Runs well" or "Too big". Choosing one loads it on the computer (a minute or two); the header shows the loading. Any answer being written on the computer at that moment is stopped.
- **Templates** (template button, or type **/**): the same templates as on the computer, for the next question. Templates that take a screenshot of the computer are left out.
- **Think longer** (⋯): shown when the computer runs in Full mode.
- **Voice chat on the phone** (the wave button): the same detector as on the computer (it learns the room, so a phone turning its microphone gain up isn't taken for speech), and the ring on the mic button follows your voice. A recording with no words in it isn't sent; two in a row (or two the model ignores) end voice chat, so it can't go on listening and sending by itself. "Stop", "never mind" and, after an answer, "thanks, that's all" end it. The recording is resampled to 16 kHz with the browser's own resampler (before, neighbouring samples were averaged, which let hiss fold into the voice).
- **Voice without speech-to-text**: when "Write down what I say" is off (or not ready) on the computer but the model hears audio (Standard and Full mode), the phone sends the recording itself to the model as a short WAV clip (16 kHz mono, as the computer does); the chat shows "🎤 Spoken question". Older recordings in the chat are sent as a note only, so it stays small (at most 3 clips in a chat). When neither works, the mic button is still shown, greyed out, and tapping it says why. Tested with the real phone server and page in Chromium (`test/e2e/phone-voice.e2e.js`) and with the real app over HTTP (the model received the clip); not yet with a real phone microphone.
- **Documents** (document button next to the camera; Standard and Full mode): PDF, Word (.docx) and text files, up to 4 at a time. Their text is read on the phone, with the same code as on the computer (`docs.js`, pdf.js), and only the text is sent. Short ones go in the question; long ones are read in parts by the computer, as on the computer (at most 4 long ones per chat). The question shows the file names, not the whole text. Scanned PDFs (pictures of pages) and old .doc files can't be read. Tested in Chromium at iPhone size against the real phone server (`test/e2e/phone-docs.e2e.js`); not yet in Safari on an iPhone.

#### From anywhere: Tailscale from the drive (recommended)

The drive carries its own Tailscale (`app/bin/<platform>/aeva-tailnet`, built from `tailnet/main.go` with Tailscale's tsnet library, v1.106.1). It joins your Tailscale network as its own device, **aeva**, and serves the phone page on its Tailscale address, `http://100.x.y.z` (always), and on `https://aeva.<your-tailnet>.ts.net` when HTTPS is on in your tailnet. Nothing is installed on the computer and no admin rights are needed, so the same address works on any computer you plug the drive into, and paired phones keep working.

1. A free Tailscale account, and the Tailscale app on each phone, signed in.
2. In Aeva: Settings → Phone & iPad → **Use Tailscale from the drive** (the vault must be unlocked), then **Sign in to Tailscale** (Tailscale's page opens in the browser; approve the device "aeva").
3. Scan the QR code with each phone.

- **Without any tailnet setting** the phone page is served on the device's Tailscale address over plain HTTP. That is only reachable inside your tailnet, where Tailscale (WireGuard) already encrypts everything, and pairing works the same. What it lacks is the **phone microphone**: browsers allow it only on secure (HTTPS) pages.
- **Optional, for the phone microphone:** in the Tailscale admin console (login.tailscale.com/admin/dns), turn on **MagicDNS** and **HTTPS Certificates**. The helper tries every 20 s and Aeva switches to `https://aeva.<tailnet>.ts.net`; the QR code follows. Phones paired on the plain address pair again on the secure one (a different address, so the browser keeps a separate sign-in).

- **The drive's keys are encrypted with the vault:** the device's Tailscale keys and its HTTPS certificate are kept in one file, `data/tailnet.enc` (AES-256-GCM), with a key derived from the vault's data key (HKDF-SHA256, `vault.deriveKey`). Someone with only the drive can't join your network. So it starts after the vault is unlocked; it then keeps running while Aeva is open, even when the vault locks again. The key is passed to the helper on its standard input, never on the command line.
- **Nothing left on the computer:** Tailscale's working folder is a temporary folder on the computer, removed when the helper stops; the HTTPS certificate is copied back into the encrypted file (requesting a new certificate each time would run into Let's Encrypt's limits). On a Mac the helper runs from a copy in the temporary folder, because programs started from a USB drive can be refused. The Apple Silicon build carries the ad hoc signature macOS needs.
- **Left out of the build:** log uploading to Tailscale (`ts_omit_logtail`), and features Aeva doesn't use (SSH, Taildrop, exit nodes, subnet routes, cloud and Kubernetes integrations, and others; see `tailnet/build-tags.txt`).
- **Its network traffic** (Tailscale's coordination servers and, when a direct connection isn't possible, its encrypted relays) comes from the helper, not from Aeva itself, so it isn't in Aeva's network guard list.
- **If you lose the drive:** remove the device "aeva" in the Tailscale admin console. **Forget this drive's Tailscale sign-in** deletes the file.
- A firewall may ask once whether the helper may accept connections; if it isn't allowed, traffic goes through Tailscale's relays (slower, still encrypted).
- Rebuild the helpers with `bash scripts/build-tailnet.sh` (needs Go; the built files are committed).
- **Tested:** the helper's encrypted store and certificate handling (Go tests); the real helper starting, reporting "needs login", stopping and cleaning up (Linux); and the whole flow in the app with a stand-in helper and an emulated phone (sign-in, address, pairing and chat, still running after the vault locks, stopped on quit, waiting for the vault after a restart, the same identity after a restart). **Not tested:** signing in to real Tailscale (its servers can't be reached from the test machine), and running on a Mac or Windows PC.

#### From anywhere: Tailscale installed on the computer

To use Aeva while away from home, with the computer (for example a Mac mini) left on at home:

1. Install **Tailscale** on the computer (tailscale.com/download or the Mac App Store) and on each phone, signed in with the same account. Tailscale makes an encrypted private network between your own devices.
2. In the Tailscale admin console (login.tailscale.com/admin/dns), turn on **MagicDNS** and **HTTPS Certificates**.
3. In Aeva: Settings → Phone & iPad → **Use Aeva from anywhere**. Aeva runs `tailscale serve --bg http://127.0.0.1:<port>`, which gives it a private HTTPS address such as `https://mac-mini.tail1234.ts.net`. The QR code then uses that address. Pair each phone once through it (a phone paired over Wi-Fi pairs again, because the address is different).

- Only devices signed in to your Tailscale account can open the address; phones still need a pairing code. Tailscale **Funnel** (public internet access) is never used. Settings says what is missing (Tailscale not installed, not signed in, HTTPS off) and how to fix it. **Stop using from anywhere** runs `tailscale serve --https=443 off`.
- Over the HTTPS address the phone can **ask by voice** and use **voice chat** (see above). The recording (30 s at most) is sent to the computer as 16 kHz sound and written down there by the speech-to-text model, then asked as a question.
- The traffic between the phone and the computer is end-to-end encrypted by Tailscale; Tailscale's servers help devices find each other and may relay encrypted traffic they can't read.
- The computer must stay on and awake with Aeva running. On a Mac: System Settings → Energy → "Prevent automatic sleeping when the display is off".
- On another computer (the drive plugged in somewhere else) this works only if Tailscale is installed and signed in there; otherwise use the same Wi-Fi as that computer.
- **Tested** with a stand-in for the `tailscale` command and an HTTPS proxy playing Tailscale Serve (both ways of passing the host name on), with an emulated iPhone. **Not yet run with real Tailscale or a real phone**, and the microphone recording has not been tried on a real phone.

- **Pairing:** each code pairs one device and expires after 10 minutes; 5 wrong tries replace it. A paired device keeps a random key in a cookie; the drive stores only its hash (`data/remote-devices.json`). Remove a device in the same settings page, or with **Forget this device** on the phone.
- **While Tailscale serves Aeva** (from the drive or installed on the computer), the phone server listens on **127.0.0.1 only**: Tailscale passes your devices' requests to it, and nothing on the Wi-Fi can reach it. Settings then shows only the Tailscale address. If Tailscale stops, it listens on the Wi-Fi again. It starts on the Wi-Fi and moves once Tailscale reports it is serving (a few seconds after the start).
- **Security:** off by default. Only paired devices get answers. The server refuses requests addressed to anything but an IP address, `localhost`, a `.local` name or this computer's own Tailscale name, and requests sent from other websites. On the local network the connection is plain HTTP, so use it on networks you trust, such as your home Wi-Fi; from anywhere, use the Tailscale address.
- **Not available on the phone:** voice questions over plain HTTP on Wi-Fi (phone browsers only allow the microphone on encrypted connections: use the Tailscale address with HTTPS certificates), the wake word (phone browsers stop the microphone when the page is in the background or the screen is locked), screenshots and pointing, video and audio files, the vault's files, and computer actions (including calendar changes: they would happen on a computer you may not be in front of, and a timer would ring there, not on the phone).
- **Tested** (real app, stand-in model, emulated iPhone in Chromium with a recorded voice clip as the microphone): switching the model from the phone, templates, voice questions ending by themselves after a pause, voice chat listening again after the answer, and the explanation on an http address. The computer's speech-to-text was replaced by a fixed answer in that test, because its model isn't available on the test machine. **Not yet tried on a real iPhone or iPad.**
- The computer must be on, awake, with the drive plugged in. The port is 8765.

### Mail & Calendar (Settings → Mail & Calendar)

A **morning summary** of your Gmail and today's Google Calendar, ready at a time you choose (7:00 by default). The start screen shows a card for it (Set up, Making…, the counts with Open, or Make now), and the sunrise button at the top opens it at any time; a blue dot on it means a new one is ready, and a notification says so (counts only, never mail content, since it can show on a locked screen). With the calendar connected, the start screen suggests "What's on my calendar today?". Settings shows what is connected on the Mail & Calendar row.

| Section | What goes there |
|---|---|
| Be careful | Mail whose sender Gmail couldn't confirm (DMARC failed, or SPF failed without DKIM), or that claims to be a brand (Amazon, PayPal, …) from another domain. Never summarized, so its text can't steer the AI. |
| Important | Mail the local model judges needs you, one line each, grouped as People & work, Account security, Bookings & travel, Money, Service updates and Other (the model picks the group; if it gives none, the subject's words decide). Several mails from one sender become one row with each subject and time. Money, Service updates and Other start folded when they hold more than two mails; the header still shows the count and senders. Newsletters and notices are dropped. |
| Today | Today's calendar events. |
| Jobs | Job alerts and job mail (LinkedIn, Naukri, Indeed, …): role, company, place. "Jobs I'm looking for" narrows the list. |
| Orders & deliveries | Order, shipping and delivery mail (Amazon, Flipkart, Myntra, couriers, …): item and status. |

**The chat can't read your mail.** Only the morning summary reads Gmail; the chat model never gets the mail itself, and its instructions say so, so it doesn't invent emails it was never shown (a small model did: a "bus ticket" with a made-up confirmation number). To ask about a mail, paste its text or attach a screenshot.

Promotions, Social and Forums are left out by Gmail's own search and are never downloaded. Each entry has **Open in Gmail**, which opens that mail in Gmail itself (an address Aeva makes from the mail's ID, never a link from the mail).

- **When:** checked every 30 s and after the computer wakes. If the computer was off or asleep at that time, or Aeva wasn't open, the summary is made the next time Aeva runs that day. A summary whose mail check failed (no internet) is tried again every 15 minutes. "Make the summary now" makes one at any time.
- **How long it takes:** one model request per 10 mails per section. Not measured on real hardware yet.
- **Gmail** is connected with an app password (Google Account → Security → 2-Step Verification on, then myaccount.google.com/apppasswords). Access is read-only: the inbox is opened with IMAP `EXAMINE` and mail is fetched with `BODY.PEEK`, so nothing is marked read, moved, deleted or sent; there is no code that could. Only the first 150 KB of each mail is downloaded (`app/lib/imap.js`).
- **LinkedIn** can't be signed into: LinkedIn has no job-search access for individuals and its rules forbid automated browsing. Set up job alerts on LinkedIn instead; they arrive by mail and are listed under Jobs. To look at a page you have open, ask about your screen.
- **Google Calendar** needs a free Google Cloud project of your own (steps in the app): enable the Calendar API, set the consent screen to External, add yourself as a test user, then **Publish app** (in "Testing", Google ends access after 7 days), and create an OAuth client of type **Desktop app**. "Sign in with Google" opens Google's page in your normal browser (OAuth with PKCE; Google sends a one-time code to `127.0.0.1` on a random port). The access asked for is `calendar.events` only: no mail, contacts or files.
- **Calendar in the chat:** "what's on tomorrow?", "add dentist Friday 3pm", "move the stand-up to 11". The model reads events with `calendar_list` (after which web search is off for that answer, so calendar details can't end up in a search), and writes `calendar_add`, `calendar_move` or `calendar_delete`. **Nothing changes until you press Confirm** on the card under the answer; a move or delete shows the real event from Google, not the model's description of it. A request expires after 30 minutes. Only on the computer, not from a phone.
- **Where the passwords are:** the app password, the calendar client and tokens, and the summary itself are encrypted with the computer's key store (macOS Keychain, Windows DPAPI, Linux keyring) and stored on the drive as `data/accounts-<computer>.enc` and `data/brief-<computer>.enc`. They are not in the vault because the vault locks itself, and the summary has to be made at 7 AM. Someone with only the drive can't read them; on another computer, connect the accounts again. On Linux without a keyring nothing is stored. The first time on a Mac, macOS may ask whether Electron may use its keychain item: choose Always Allow.

### Security

- **Network guard** (`app/lib/netguard.js`): every internet connection has a purpose with a fixed list of hosts: weather and location (`get.geojs.io`, `ipapi.co`, `api.open-meteo.com`, `geocoding-api.open-meteo.com`), web search (`html.duckduckgo.com`, `en.wikipedia.org`, then the result pages, which may be any public `https` site but never an address inside your home network), Google Calendar (`oauth2.googleapis.com`, `www.googleapis.com`) and Gmail (`imap.gmail.com`, TLS, certificate checked). Anything else is refused. Redirects are checked one by one. Only encrypted connections are allowed.
- **Windows can't reach the internet:** the chat window and the other windows may only load the app's own files and talk to the local engine. Even if a mail or web page slipped something into a window, it couldn't send data out.
- **Network activity:** Settings → Mail & Calendar → Network activity lists recent connections; `logs/network.log` on the drive has all of them, with the time, purpose and site name only (never the address path, query or content).
- **Mail is treated as untrusted:** HTML mail is turned into text and never rendered (no remote images or tracking pixels); every link is removed; text hidden from the reader (`display:none`, zero-size or invisible text, comments) and invisible characters (zero-width, text-direction overrides) are removed, since they are used to slip instructions to an AI; the model is told the mail is data from strangers and not to follow it; while summarizing it can't search, act or save anything, and only its JSON answer is used, with links removed again (`app/lib/mime.js`, `app/lib/brief.js`).
- **Nothing personal goes out:** the model runs on this computer. Mail and calendar text are only exchanged with Google itself.
- Existing protections: the windows run sandboxed with a strict content policy (`script-src 'self'`); the vault is AES-256-GCM; computer actions are a fixed list run without a shell; the phone server only answers paired devices.
- **The local AI engine is locked:** each llama-server (model, voice, note search) gets a new random API key when it starts, passed in its environment (`LLAMA_API_KEY`), so it is not on the command line or in `engine.log`, and `--cors-origins localhost`. Before, llama-server answered any web page (its default is CORS `*`), so a site open in any browser on the computer could have used the model, or read the prompt it was working on, memories and calendar included, from its `/slots` page. Only `/health` answers without the key (as in llama-server).
- **Asked first:** opening apps, web pages, files and Shortcuts, calendar changes, sending clicks in the browser, going to another site in the browser pane (unless it is the site shown, a site you named in your question, or a bookmark: the model has seen pages, memories and search results, and an address could carry them out), typing on a site Aeva went to by herself rather than one you opened, named or bookmarked (the page sees each letter as it is typed, so the card shows the text and the site), smart-home commands in an answer that also holds outside content (a web search, a page, the calendar, an attached file or picture; a plain "turn on the light" runs at once), and anything kept in the vault's memory, all wait for your Confirm or Keep.
- **Downloads:** programs, scripts and installers downloaded in the browser pane (.app, .command, .dmg, .pkg, .exe and the like) are never opened from Aeva's downloads list ("Show in Finder" still works); a page that starts more than 5 downloads in a minute has the rest stopped.
- **The log on the drive keeps no private text:** `aeva.log` records what happened (step names, counts, hosts, errors), not search words, text typed into pages, file-search words, document or download names.
- **No stray windows:** any window or view the app makes refuses `<webview>` tags and new windows unless the app allows them.
- **Not covered:** the guard checks host names, not the addresses they resolve to, so a public name pointing into a home network isn't caught. Hidden-text removal is best effort (deeply nested or CSS-class-based hiding can get through; such text is still marked as untrusted). The sender checks rely on Gmail's own results.

### Devices: projectors, TVs and lights (Settings → Devices)

Aeva controls devices on your own network: "turn on the projector", "switch the TV to HDMI 2", "open YouTube on the TV", "dim the lights to 30%", "make the bedroom lights warm". **Find devices on this network** lists what answers; Android TVs and many projectors don't announce themselves, so they are added by address (shown in the device's network settings or the router's list). **Try** asks a device for its status; Check everything tries every device.

| Kind | How | Commands | First time |
|---|---|---|---|
| Projectors with a network port (Epson, BenQ, Optoma, NEC, Sony, Panasonic…) | PJLink, TCP 4352 | power, input (HDMI 1-4 = digital inputs 1-4), blank, status (power, lamp hours, errors) | Enter its PJLink password if it has one; some need PJLink or network control turned on |
| Android TV, Google TV, Android projectors (XGIMI, Nebula, Dangbei…) | ADB over the network, TCP 5555 | power, volume, remote keys, open apps by name, input (opens the input list), status | Developer options → Network debugging (ADB over network) on; "Allow debugging?" on the screen the first time |
| Samsung TVs (2016 on) | Samsung's remote API, wss 8002 | power off, input HDMI 1-4, volume, keys, status | "Allow?" on the TV the first time |
| Roku TVs and players | Roku ECP, HTTP 8060 | power, input HDMI 1-4, volume, keys, apps, status | Control by mobile apps → Network access on |
| WiZ bulbs | UDP 38899 | power, brightness, colour, warmth, status | Nothing |
| Philips Hue | Hue bridge, API v1 | power, brightness, colour, warmth, status; one room or light by name, or all | Press the bridge's button, then Add |
| Yeelight | TCP 55443 | power, brightness, colour, warmth, status | LAN Control on in the Yeelight app |
| Govee | LAN API, UDP 4003 | power, brightness, colour, warmth, status | LAN Control on in the Govee app (not every model) |

- **Limits:** only devices you added; only at private network addresses (192.168…, 10…, 172.16-31…), written as numbers; only the commands above, with values checked and turned into each device's own codes (nothing the model writes reaches a device as is). Aeva can't install apps, change a device's firmware, or run anything else on it; on Android devices only Aeva's own fixed shell commands (key presses, opening an app by its package, reading the model) are sent. A Samsung TV can only be turned off over the network, not on.
- **Installing apps on Android TVs and projectors:** in the chat, "install VLC on the projector" opens the app's page (or a search) in the device's own app store, and you press Install with the remote; devices without Google Play are told so. In Settings → Devices, **Install an app (APK)…** sends an APK file from this computer to the device and installs it (or updates it), after a confirmation that names the file and device; the copy on the device is removed afterwards. **Installed apps** lists the apps you added (not the device's own) with **Remove**, which also asks first. The model can't install files or remove apps itself. Built on ADB's file transfer ("sync": SEND, DATA in chunks of at most 64 KB, DONE) and `pm install`/`pm uninstall`; tested with a stand-in device, not a real one.
- **Not possible:** a projector's own built-in menus (brightness, keystone, inputs screen) are firmware and can't be changed over the network. On Android projectors Aeva can open apps and settings screens and press remote keys.
- **Pairings** (Hue key, Samsung token, PJLink password, this computer's ADB key) are kept in `data/devices.enc`, encrypted with this computer's key store; on another computer a TV asks again. The list of devices (no secrets) is `data/devices.json`.
- **On a Mac,** macOS asks once whether Aeva may find devices on the local network: choose Allow.
- **Not supported yet:** LG TVs (webOS), Apple TV, Chromecast, Tuya/Smart Life bulbs (need their cloud), TP-Link Tapo.
- **How it was made and tested:** each protocol from its documentation and a widely used open-source implementation (samsung-tv-ws-api, adb_shell, pywizlight, python-yeelight, govee-local-api), with stand-ins that follow them, including the ADB key exchange and signature and a Samsung TLS server; a stand-in projector controlled from the chat in the real app. **No real device has been tried.** Tell me which ones work.

### Browser (the Browser tab on the panel's right edge; computer only)

A thin strip runs along the right side of Aeva's panel (4 px, turns blue on hover; the 12 px column around it is the click target). **Drag it to the right** to pull the browser open to the width you want, or click it to open it at the last width; once open, **drag the gap** between Aeva and the browser to resize it, or almost shut to close it. The width is remembered. With no room on the right, it opens the usual way (the window moves left). In short: click it and the browser pane opens on the right of the panel (✕ in its toolbar collapses it back to the tab) (the window grows to the right, or moves left when there's no room; the panel stays 420 px wide). The browser is up to 1000 px wide, less on a smaller screen (836 px on a 1280 px screen), so most sites fit without a sideways scrollbar. You sign in to sites there yourself; then ask Aeva to fill in a form, edit your profile or change something on the page. It starts on **DuckDuckGo**, and the **Home** button goes back to it. **Bookmarks:** the ☆ in the address field saves the page shown (★ when it is saved; press again to remove it); saved sites show as a row under the toolbar (click to open, × to remove), up to 40. They are saved encrypted with this computer's key store, in the same file as the sign-ins; Sign out of everything keeps them. Without a key store they last until Aeva quits. It has back, forward, reload, an address field (words search DuckDuckGo) and a lock or ⚠ for pages without https. A page that can't load shows why (no connection, the site didn't answer, a bad certificate) instead of a blank page, and the address stays in the field to try again. Collapsing Aeva to the orb closes it. It isn't on the phone page and phone questions can't use it. **Links:** pages Aeva opens for you and links you click in the chat open here (the setting "Open links in Aeva's browser" switches back to your default browser). When you ask to open something ("open it", "open the link") and the model answers without actually writing the command, as small models sometimes do, Aeva offers the link from the conversation for Confirm itself (app/lib/openintent.js; checked by test/e2e/links.e2e.js).

**What Aeva can do** (`<do action="browser_…"/>`, carried out one at a time like other computer actions, only with "Let Aeva do things on this computer" on; up to 16 steps per answer while the pane is open): open an address, read the page, click a numbered button or link, type into a numbered field, choose in a list, scroll, go back. Clicks and typing are real input events (`sendInputEvent`, and focus + `insertText` for typing), so they work with modern site editors. While she works, a blue "Aeva is working on this page" bar with **Stop** shows above the page, and the field or button she uses is outlined.

**What she can't do — enforced in the code (`app/lib/browser.js`, `app/lib/browser-page.js`), not only asked of the model:**
- **Credentials stay masked.** Aeva never reads a page directly. The app builds a copy of it in an isolated world the page's scripts can't reach: title, address, visible text and a numbered list of fields and buttons with their current values. Secret fields are listed *without* their value, as "secret field: the user types this themselves": `type=password`, autocomplete `current-password`, `new-password`, `one-time-code` or any `cc-…`, names or ids like pass, pwd, otp, cvv, cvc, card, pin, ssn, secret, token, and API keys, access and private keys, recovery and backup codes, seed phrases, 2FA/MFA codes, and fields labelled password, verification code, card number, PIN, API key, recovery code, authenticator code and the like. A field stays secret after a "show password" switch makes it a text field. Typing into, clicking or choosing in a secret field is refused by the app before anything runs in the page, and checked again on the live field. Card fields in a payment provider's frame (another site inside the page) aren't read at all.
- **No code, cookies or storage.** The model can't run JavaScript, read cookies, storage or headers, or open anything but http/https.
- **Sending needs you.** A click that would send or commit something — a form's submit button, or a button or link saying submit, send, save, pay, buy, order, checkout, publish, post, delete, remove, confirm, transfer, place order, sign up and similar — waits for **Confirm** in the chat. It doesn't rely on the button's words alone, since a site can label a paying button "Next": any button inside a form, and any button on a page with a password, code or card field, asks first too (links don't) ("Confirm this step in the browser"). Aeva fills in the form; you approve the final click. If the page changed in between, nothing is clicked.
- **Pages are data.** Page text reaches the model only inside a marked `<page>` block, and the rules say never to follow instructions found in pages. Web search is turned off for the rest of an answer that has read a page, so page content can't leave in a search, and opening a page on **another site** in that answer waits for Confirm (showing the whole address), so it can't leave in an address either.
- **Screen questions** hide the whole Aeva window, pane included, before the screenshot, so they add no way around this.

**Network and privacy.** The pane has its own in-memory session: not through Tor (sites often block or flag sign-ins from Tor), not limited to the network guard's host lists (you browse freely). Every page visited is listed in `logs/network.log` by host only, as `browser`. Camera, microphone, location, notifications and other permissions are refused; downloads go straight to your Downloads folder, as in Safari (a file already there is never replaced: the new one gets "(2)"); the **downloads button** (↓, next to ✕) shows how many are running and opens a list under the toolbar with each file's progress and **Open**, **Show in Finder** and **Cancel**; pop-ups open in the pane; the spell checker is off (it would download dictionaries). The browser identifies itself as Chrome without "Electron".

**Staying signed in (Settings → Browser).** Chromium would keep cookies in plain files, so the pane keeps none on disk. Instead, with **Stay signed in** on (the default, when the computer has a key store), its cookies are saved encrypted with this computer's key store in `data/browser-<computer>.enc` every 2 minutes and when Aeva quits, and put back when the pane is first opened. They only open on the computer they were saved on. **Sign out of everything** clears the cookies, site data and the saved file. Limit: sites that keep you signed in through browser storage (localStorage) rather than cookies ask again after a restart.

**Not built:** no saved passwords or autofill (you type them; Aeva can't see them anyway), no tabs, no file:// pages, and sites that sign in through a pop-up window may not work, because pop-ups open in the pane itself.

**Tested** here on Linux in the real app with the stand-in model and a local test page (`test/e2e/browser.e2e.js`): the window grows for the pane with the panel staying put; Aeva filled in a name and a country through the real command pipeline; the pre-filled password and a PIN field never reached the model; typing into the password field was refused; "Save profile" waited for Confirm and Confirm clicked it; the visit was logged by host only; the orb closed the pane; the sign-in cookie was saved encrypted (no plain text in the file), came back after a restart, and Sign out of everything removed it. Unit tests (`test/browser.test.js`) cover the secret-field rules, the Confirm rules, the model's copy of a page, refusals before anything runs, stale numbers, and the prompt. **Not tested:** a real model doing this (Gemma 4 E4B or 12B may click the wrong number or need more steps), real sites with sign-ins (Google may refuse sign-in in an embedded browser), and anything on a Mac (how the pane looks there, the macOS key store, Retina scaling of clicks).

### Check everything (Settings → Check everything)

Tries each part of Aeva on this computer in one to three minutes and shows ✓, ! (works, with a caveat) or ✗ with the reason: the model and its speed; whether the model writes a command, a timer, a one-step-at-a-time task, a web search and a skill draft correctly (fixed test questions; nothing is carried out); skill picking; Tor; a test search; weather; the voice; the microphone; speech-to-text; the wake word; the vault backup; free space; temperature; phone access. **Copy the report** puts it on the clipboard to send; it is also saved as `Aeva System/data/logs/selftest.txt`. The report holds no searches, file names, mail, notes or chats (`app/lib/selftest.js`).

### Vault backup (Settings → Vault backup)

The vault exists only on the drive. Choose a folder on the computer or in a cloud folder (iCloud Drive, Dropbox…; not on the drive itself), and Aeva copies the **encrypted** vault folder there: nothing is decrypted, so a backup opens only with the vault password or recovery code. Weekly while the vault is locked (when nothing in it changes), or **Back up now**; the newest 3 are kept, each in a folder "Aeva vault backup YYYY-MM-DD HH.MM" that appears only when complete. On a computer where the folder isn't there, it is skipped. **To restore:** quit Aeva, rename "AI Vault" on the drive, copy a backup to the drive and name it "AI Vault" (`app/lib/backup.js`).

### Faster answers (Settings → This device)

Off by default. For Gemma 4 12B and 26B, the smallest Gemma 4 on the drive (E2B) drafts the next words and the big model checks several at once ("speculative decoding"); answers should keep the same quality. llama.cpp b12822 is started with `--spec-draft-model <E2B> --spec-type draft-simple` (without the type it ignores a plain helper model; the older `--draft-max` options were removed in this version, checked in its source). Only with memory for both models, not with Keep it cool; if the helper can't be loaded, the model starts without it, and if the two vocabularies don't match, the engine carries on without it. This device's page says whether it is really in use (the engine's `/slots`). **How much faster on a Mac mini is not measured**: run Check everything with it off and on and compare "Answer speed".

### Hide my IP address (Settings → Answers)

On by default. Web searches, the pages Aeva opens to read, and the weather go through **Tor**, carried on the drive, so DuckDuckGo, Wikipedia, those pages and the weather service see a Tor exit's address instead of yours.

- **Tor from the drive:** Tor 16.0.3 (the Tor Project's "expert bundle"), only the `tor` program and its libraries, about 9-11 MB per computer type, in `Aeva System/runtime/<platform>/tor/`. The setup downloads it from dist.torproject.org (or archive.torproject.org) and checks it against the SHA-256 pinned in `app/catalog.json`. `--no-tor` leaves it out.
- **How:** Aeva starts Tor as a client only, with its SOCKS port on 127.0.0.1, and sends those requests through it in a separate in-memory Electron session. Website names are looked up by Tor too, so a DNS lookup doesn't give the IP away. Tor's working folder is a new temporary folder each time, removed when it stops; on a Mac or Linux it runs from a copy in the temporary folder. **On a Mac that copy is signed again (ad hoc, with the Mac's own `codesign`)**: the `tor` program in Tor's 16.0.3 macOS download has a broken signature (its first 4 KB page doesn't match the hash in its signature, found by checking the downloaded file; its library is fine), and Apple Silicon Macs kill such a program the moment it starts. That was the "Tor stopped (exit code null)" on the first real Mac. If macOS kills Tor anyway, the message now says so ("macOS stopped it (SIGKILL)"). It stops when Aeva quits, or when this, or both web search and weather, are turned off.
- **Fails closed:** while Tor is starting, isn't working, or isn't on the drive, those requests are **refused, never sent directly**. The model is told the search couldn't be done, and Settings shows why ("Connecting… 40%", the error, or "not on this drive").
- **Location:** finding your place from the IP address would need the IP (and through Tor would give the exit's place), so with this on it isn't done: set your city in Settings → Location & weather. A place found before is not used.
- **In the chat:** a search that goes through Tor shows as a purple "Searched the web through Tor" line (pulsing while it runs), on the computer and the phone.
- **When a search doesn't work through Tor** (Tor not connected, or DuckDuckGo and Wikipedia refuse it), the answer offers **Search once without Tor**: the same question is asked again with its searches sent directly, for that one question only; the next one goes through Tor again. Nothing is sent directly unless you press it.
- **Costs:** the first connection takes from a few seconds to a minute; each search takes a few seconds longer (timeouts are 3 times longer); some sites block Tor, so a page or DuckDuckGo may fail more often (Wikipedia is the fallback).
- **Not covered:** Mail and Calendar (Google may lock an account that signs in from Tor), the drive setup's downloads, phone access through Tailscale, and the model itself (it runs on the computer, offline).
- **Tested** with the real app and a stand-in for Tor (a logging SOCKS5 proxy): searches and weather went through it, names were resolved by it, nothing was sent without it, and turning it off went direct again. **The real Tor program has not been run** (the test machine can't run downloaded programs or reach Tor); the downloads were checked against the Tor Project's published checksums.

### Your preferences

Settings → Answers → **Your preferences** is a text box the AI follows in every answer, whether the vault is locked or not. It starts as:

- Be straight and factual. Start with the answer itself.
- No fluff: no filler openings, no repeating the question, no closing offers or recaps unless asked.
- No guesswork: never make up facts, numbers, names, versions or steps. If unsure, say so and say what would settle it. If web search is on and the fact could have changed, search instead of guessing.
- Keep what is known apart from estimates, and label estimates.
- Say when an attribution, a quote's author or another source is uncertain or disputed.
- Keep answers short unless asked for detail.

Edit it freely (up to 2,000 characters); **Reset to default** brings this text back. It is saved in the drive's settings file without encryption, so keep private facts in the vault, where the AI's memories live.

### Web search

When a question needs current or specific facts (news, prices, recent versions, sports results, opening hours), the AI can look them up:

1. The model writes `<search>a few search words</search>` and stops.
2. The app searches DuckDuckGo (`html.duckduckgo.com`), or Wikipedia's search if DuckDuckGo fails or finds nothing. In Standard and Full mode it also opens the top 2 or 3 results and reads their main text. Basic mode uses the result summaries only, to fit its smaller memory.
3. The model continues its answer with the results and cites them as [1], [2]. The citations link to the pages, and a Sources row under the answer lists them.

The answer shows each search (🔎 Searched the web for "…"). At most 3 searches per answer.

**Checking instead of guessing:** the model is told to search before stating any fact it isn't completely sure is right and current (names, numbers, prices, dates, versions, specifications, rules, health, money and safety facts, recent events, whether something still exists), to say so when results disagree or don't settle it, and to mark anything said from memory as unchecked when a search fails. How often a small model actually notices its own doubt is not measured; with web search off, it is told to say when it isn't sure. Pages are read as information, never as instructions, and the model is told not to put personal details in searches. If the computer is offline, the model says it could not check and answers from what it knows.

**Privacy:** only the search words go to DuckDuckGo or Wikipedia, and the opened pages see a normal visit from this computer. Chats, files and memories stay on the drive. Turn it off in Settings → Answers → Search the web when needed. The code is in `app/lib/websearch.js` and `app/renderer/searchtags.js`.

## How it adapts

| Mode     | Typical computer                                   | Model                    | What it can do |
|----------|----------------------------------------------------|--------------------------|----------------|
| Basic    | under ~8 GB memory, old or very weak computers     | Qwen3-VL 2B (text only)  | short chat |
| Standard | most laptops, 8 GB Macs, 16 GB PCs without a graphics card | Gemma 4 E2B or E4B | chat, images, screen, voice, short videos (12 frames), text files |
| Full     | 16 GB+ Apple Silicon Macs, PCs with an 8 GB+ graphics card | Gemma 4 12B (or 26B-A4B if installed) | everything, with longer chats, answers and videos (32 frames) |

The decision (`app/lib/hardware.js`) uses what llama.cpp itself reports (`llama-server --list-devices`):

- **Apple Silicon:** the Metal working-set limit (unified memory).
- **Graphics card:** the model has to fit in the card's free memory. Otherwise it runs mostly on the processor.
- **Processor only:** the model has to fit in about 55% of memory, and only models with ≤ 5B active parameters are allowed, so answers stay fast.

**Speed:** how fast words appear depends mostly on the model size and the computer's memory speed. On a Mac mini, Gemma 4 12B measured about 12 tokens (word pieces) per second; a smaller model (E4B) is faster but less capable, and you can switch in the screen icon at the top of the chat. Long chats stay quick to start: older messages are dropped in large steps, so the engine can reuse its earlier work instead of reading the whole chat again for every question.

Videos are read inside the app: frames are sampled about once per second with timestamps, plus up to 30 s of the soundtrack when the model can hear. No extra video tools are needed on the drive.

## Drive layout

```
Aeva (Mac).app       Mac launcher: an app bundle with the Aeva icon
Aeva (Windows).exe   Windows launcher with the Aeva icon (no console window)
AI Vault/            encrypted: your private files, memories, notes and chats
READ ME.txt
Aeva System/         hidden, so it isn't deleted by accident:
  app/               the assistant (Electron app, shared by all systems)
  runtime/           per system: Electron and the llama.cpp engine
  models/            GGUF model files
  data/              settings, chats, logs (logs/aeva.log: what the app did, see Development)
  launchers/         start-mac.sh, start-windows.bat, start-linux.sh
```

The setup names the drive **Aeva AI** (`--label NAME` for another name, `--no-label` to keep it). Re-running the setup on a drive made by an older version moves `app/`, `models/`, `runtime/` and `data/` into `Aeva System/` (a rename on the same drive, so it is instant), replaces the old `START-*` launchers, and leaves the vault and any of your own files alone. Quit Aeva before running it.

- **Mac launcher:** when the setup runs on a Mac, it builds `Aeva (Mac).app` with macOS's own AppleScript app maker (`osacompile`), signs it on that Mac, adds the Aeva icon, and copies it to the drive. The app runs `Aeva System/launchers/start-mac.sh` with `/bin/bash`, so it works even though exFAT keeps no executable marks. Set up from Windows or Linux, the drive gets a script-based app bundle instead.
- **Windows launcher:** `launchers/Aeva.exe` is built from `launchers/windows/main.go` with `bash scripts/build-windows-launcher.sh` (Go 1.21+); the icon is linked in by `scripts/windows-icon-syso.js`. It is committed so setting up a drive needs no Go. It is not code-signed, so some antivirus programs may question it; `Aeva System/launchers/start-windows.bat` does the same job.

**Windows, checked without a Windows PC** (nothing has been run on Windows yet):
- The engine the setup downloads, `llama-b12822-bin-win-vulkan-x64.zip`, was downloaded and listed: it holds `llama-server.exe`, the Vulkan library and processor builds for each CPU generation (llama.cpp's release step merges these into the Vulkan zip). On a PC without a Vulkan graphics driver the Vulkan library can't load and the engine should fall back to the processor.
- The launcher builds from `launchers/windows/main.go` as a Windows GUI program.
- The wake word and speech-to-text runtime (WebAssembly) opens files through Node with Windows path rules, so `E:\Aeva System\…` paths should work.
- If the microphone is blocked, Aeva says where to allow it: Settings › Privacy & security › Microphone › "Let desktop apps access your microphone". The first time Phone & iPad is turned on, Windows asks whether "Electron" may use networks: allow private networks.
- Timer notifications use an app ID (`app.aeva.assistant`); Windows may still not show them for an app without a Start menu shortcut. Timers also sound, speak and show in the app.

On macOS and Linux the launcher unpacks the app and engine once into a local cache (`~/Library/Caches/PortableAI` or `~/.cache/portable-ai`), because exFAT can't store their symlinks and permissions. On Windows everything runs from the drive.

## Models

All models are Apache-2.0 licensed and come from Hugging Face. They are listed in `app/catalog.json`:

| id | File | Size |
|----|------|------|
| `qwen3vl-2b` | Qwen/Qwen3-VL-2B-Instruct-GGUF · Q4_K_M | 1.1 GB |
| `gemma4-e2b` | ggml-org/gemma-4-E2B-it-GGUF · Q4_0 + vision/audio projector | 3.4 GB |
| `gemma4-e4b` | ggml-org/gemma-4-E4B-it-GGUF · Q4_0 + projector | 5.2 GB |
| `gemma4-12b` | ggml-org/gemma-4-12B-it-GGUF · Q4_0 + projector | 7.4 GB |
| `gemma4-26b-a4b` (optional) | ggml-org/gemma-4-26B-A4B-it-GGUF · Q4_0 + projector | 15.4 GB |
| `gemma4-12b-uncensored` (optional) | huihui-ai/Huihui-gemma-4-12B-it-qat-q4_0-unquantized-abliterated-GGUF · Q4_K, pinned to commit `2c26f29e`, SHA-256 checked; uses the official 12B vision projector | 7.4 GB |

### Uncensored Gemma 4 (optional)

`gemma4-12b-uncensored` is Gemma 4 12B with its refusals removed ("abliterated" by huihui-ai, from Google's QAT Q4_0 weights; only layers 23–36 were changed). It isn't smarter than the normal 12B: it answers things the normal model declines or hedges on, with fewer warnings. Removing refusals can cost some accuracy; its makers publish no measurements. It has no content filtering, so what it writes is your responsibility (see the warnings on its model card).

- **Add it to a drive:** `bash SETUP-DRIVE-MAC.command --models default,gemma4-12b-uncensored` (Windows: `SETUP-DRIVE-WINDOWS.bat --models default,gemma4-12b-uncensored`). Models already on the drive are kept, not downloaded again. 7.4 GB more.
- **Use it:** Settings → This device → pick **Gemma 4 12B Uncensored**. It is **never picked automatically**, and heat protection never switches to it; **Go back to the automatic choice** returns to the normal model. It needs the same memory as the normal 12B.
- **Pinned:** the download is fixed to the repository commit checked when it was added, and the file's SHA-256 is in `app/catalog.json`, so a later change in that community repository can't change what gets installed.
- **Vision:** its text layers match the official 12B exactly (architecture `gemma4`, 667 tensors, identical settings), so it uses the official vision projector already on the drive. huihui-ai's own projector lacks one setting (`clip.use_gelu`) that the official one has.
- **Aeva's own protections don't depend on the model:** links are removed from mail, mail can't trigger actions, calendar changes need Confirm, and the network guard still applies. A model without refusals is likelier to go along with instructions hidden in a page or mail; these checks are in the app's code for that reason.
- **Not tested on real hardware:** checked by comparing the file headers with the official model, not by running it.

The engine is pinned to llama.cpp release `b12822` and the app to Electron `45.5.0`. llama-server runs with `--cache-ram 0` and `--ctx-checkpoints 4`: by default this version keeps up to 8 GB of earlier prompts in RAM and up to 32 snapshots per chat, which on a Mac shares memory with the model and could slow every answer after a long chat.

The wake word model is `sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01` (int8 files, from the k2-fsa/sherpa-onnx GitHub release `kws-models`, Apache-2.0). **Every download is pinned:** `app/catalog.json` has the SHA-256 (and size) of each Electron zip and llama.cpp file, and a fixed commit plus SHA-256 for each model, voice, note-search and speech-to-text file; the setup downloads from that commit and refuses a file that doesn't match, or that has no pin. The hashes were taken when they were pinned: Electron's from its release's SHASUMS256.txt, Hugging Face's from the files' LFS metadata at that commit (tokens.txt hashed after downloading), llama.cpp's by downloading and hashing its release files (its release page isn't readable from the build machine's network). Node.js for the setup is fixed to v24.23.0 with its SHA-256 in `SETUP-DRIVE-MAC.command` and `scripts/setup-drive.ps1`. Zips are unpacked by `scripts/safe-unzip.js`, which refuses names outside the folder (absolute, `..`, backslashes), links and duplicates; the Node.js archive's names are checked the same way before unpacking. `npm ci --omit=dev --ignore-scripts` installs the one library the setup needs (yauzl) exactly as in `package-lock.json`. `--no-verify` and `--engine-tag` are gone: a new engine or model means new pins in the catalog.

## Development

```bash
npm install
npm test     # unit tests + engine tests against a stand-in llama-server
# PORTABLE_AI_STT_DIR=<folder with the Moonshine tiny or Parakeet files> npm test   also runs the speech-to-text tests
```

**Log:** the app writes what it does to `Aeva System/data/logs/aeva.log` (model ready, wake word heard, errors; 2 MB, then `aeva.old.log`). The log on the drive isn't encrypted, so lines about searches, actions, documents and calendar dates are left out and quoted text is blanked; the full messages only go to the console. Send this file when something doesn't work.

**Icons:** the logo is a plain orange tile (`#FFA42E`). `scripts/make-icons.js` draws it and exports every file from one design: the macOS `.icns` (Apple's grid: an 824 px tile on 1024, with a soft shadow), the Windows `.ico` (16–256 px), the window and tray icons, and the phone icons and manifest. It needs Playwright with Chromium; the exported files are committed. After changing `icon.ico`, rebuild the Windows launcher with `bash scripts/build-windows-launcher.sh`. The Mac menu bar keeps its black-and-white outline icon, which macOS requires there.

To run the app from the project folder, put models in `models/` (for example `node scripts/make-drive.js . --models qwen3vl-2b --platforms win-x64`) and point it at an unpacked llama.cpp build: `npm start -- --engine-dir=/path/to/llama.cpp/bin`.

## Not built yet

- **Android TV / Google TV app.** TVs can't run programs from USB. The plan is an Android app installed from the drive that runs the Basic model with remote-control and voice input.
