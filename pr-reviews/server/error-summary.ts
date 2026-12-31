// Git puts the cause on a later line, after the command or the list of refs.
// Paseo puts the full gh command with its query in some errors. The first part is enough.
export function errorSummary(error: string | null) {
  const text = error ?? "unknown error";
  return text.match(/^(?:fatal|error): .+$/m)?.[0] ?? text.split(/:\s*gh |\n/)[0];
}
