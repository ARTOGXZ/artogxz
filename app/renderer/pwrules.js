'use strict';
// Rules for the vault password, used by the vault itself (lib/vault.js, which enforces them
// when a password is set) and by the setup screen (vault-ui.js, which explains them as you type).
// The vault's key file can be copied off the drive and guessed at offline, so the password
// has to hold up against lists of common passwords, not just be 8 characters long:
//   - at least 10 characters
//   - shorter than 16: at least two kinds of character (lower case, upper case, digits, symbols)
//   - at least 5 different characters, and not a run like "abcdefghij", "1234567890" or "qwertyuiop"
//   - not a common password, even with digits or symbols added before or after ("Password2024!")
// A sentence of several words (16 characters or more) passes without mixing kinds.
// problem(pw) returns the first rule it breaks, in words, or '' when it is fine.
(function (root) {
  const MIN = 10;
  const PASSPHRASE = 16;
  // Common passwords and words people build them from (lower case, letters only: digits and
  // symbols around them are taken off before comparing).
  const COMMON = new Set(('password passw0rd passwort motdepasse contrasena qwerty qwertz azerty asdfgh zxcvbn iloveyou welcome letmein '
    + 'admin administrator login monkey dragon master sunshine princess football baseball soccer cricket shadow superman batman '
    + 'starwars pokemon whatever trustno freedom computer internet secret changeme default hello michael jennifer jessica charlie '
    + 'aeva aevaai vault myvault mypassword newpassword password one onetwothree abc abcdef abcdefgh').split(/\s+/));
  const ROWS = ['abcdefghijklmnopqrstuvwxyz', '01234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'qwertzuiop', 'azertyuiop'];

  function kinds(pw) {
    return [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  }

  // Runs along the alphabet, digits or a keyboard row (either way), as a share of the password.
  function isRun(pw) {
    const s = pw.toLowerCase();
    for (const row of ROWS) {
      for (const r of [row, [...row].reverse().join('')]) {
        if (r.includes(s)) return true;
        // Mostly a run, e.g. "qwertyuiop1" or "1234567890!".
        for (let n = s.length - 1; n >= Math.max(MIN - 1, s.length - 2); n--) {
          for (let i = 0; i + n <= s.length; i++) if (r.includes(s.slice(i, i + n))) return true;
        }
      }
    }
    return false;
  }

  function problem(pw) {
    const p = String(pw == null ? '' : pw);
    if (p.length < MIN) return `Use at least ${MIN} characters.`;
    if (new Set(p.toLowerCase()).size < 5) return 'Use more different characters.';
    if (isRun(p)) return 'That is a run of letters or keys that is easy to guess.';
    const core = p.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '').replace(/[@4]/g, 'a').replace(/0/g, 'o').replace(/[1!]/g, 'i').replace(/3/g, 'e').replace(/\$|5/g, 's');
    const repeated = core && core.length < p.length && /^(.+?)\1+$/.test(core) ? core.match(/^(.+?)\1+$/)[1] : core;
    if (COMMON.has(core) || COMMON.has(repeated) || (core.length >= 3 && [...COMMON].some((w) => w.length >= 5 && core === `${w}${w}`))) return 'That is a common password: pick something less guessable.';
    if (/^(.)\1+$/.test(p) || /^(.{1,3})\1{2,}$/.test(p)) return 'Avoid repeating the same few characters.';
    if (p.length < PASSPHRASE && kinds(p) < 2) return `Mix in capitals, digits or symbols, or use a sentence of ${PASSPHRASE} characters or more.`;
    return '';
  }

  // For the strength meter: 0 not allowed, 2 OK, 3 strong.
  function strength(pw) {
    const p = String(pw || '');
    if (problem(p)) return 0;
    return p.length >= PASSPHRASE || (p.length >= 12 && kinds(p) >= 3) ? 3 : 2;
  }

  const api = { problem, strength, MIN, PASSPHRASE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiPwRules = api;
})(typeof self !== 'undefined' ? self : this);
