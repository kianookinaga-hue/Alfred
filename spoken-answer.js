// Shared by the server and the on-device speech path.
import "./spoken-text.js";
export function spokenAnswer(value) {
  return globalThis.AlfredSpokenText(value);
}
