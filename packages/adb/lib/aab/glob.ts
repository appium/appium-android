// Port of bundletool 1.18.3 `PathMatcher` (the glob dialect of `BundleConfig.compression`).
const REGEXP_SPECIAL_CHARS = new Set('<([{\\^-=$!|]})?*+.>');

/**
 * Converts a bundletool glob to a regular expression that must match the whole path.
 *
 * @throws {Error} If the glob is malformed
 */
export function globToRegExp(glob: string): RegExp {
  let re = '^';
  let inGroup = false;
  let groupStart = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    switch (c) {
      case '\\':
        if (i === glob.length - 1) {
          throw new Error(`Invalid glob '${glob}': no character to escape`);
        }
        re += `\\${glob[++i]}`;
        break;
      case '*':
        if (glob[i + 1] === '*') {
          i++;
          re += '.*?';
        } else {
          re += '[^/]*';
        }
        break;
      case '?':
        re += '.';
        break;
      case '[': {
        const open = i;
        re += '[';
        i++;
        if (glob[i] === '^') {
          re += '\\';
        } else if (glob[i] === '!') {
          re += '^';
        }
        while (i < glob.length && glob[i] !== ']') {
          if (glob[i] === '/') {
            throw new Error(`Invalid glob '${glob}': '/' is not allowed within a character set`);
          }
          re += glob[i++];
        }
        if (i === glob.length) {
          throw new Error(`Invalid glob '${glob}': no matching ']' for the '[' at ${open}`);
        }
        if (i === open + 1) {
          throw new Error(`Invalid glob '${glob}': empty character set`);
        }
        re += ']';
        break;
      }
      case '{':
        if (inGroup) {
          throw new Error(`Invalid glob '${glob}': cannot nest groups`);
        }
        groupStart = i;
        inGroup = true;
        re += '(?:';
        break;
      case '}':
        if (!inGroup) {
          throw new Error(`Invalid glob '${glob}': no matching '{' at ${i}`);
        }
        re += ')';
        inGroup = false;
        break;
      case ']':
        throw new Error(`Invalid glob '${glob}': no matching '[' at ${i}`);
      case ',':
        re += inGroup ? '|' : ',';
        break;
      default:
        re += REGEXP_SPECIAL_CHARS.has(c) ? `\\${c}` : c;
    }
  }
  if (inGroup) {
    throw new Error(`Invalid glob '${glob}': no matching '}' for the '{' at ${groupStart}`);
  }
  return new RegExp(`${re}$`, 's');
}
