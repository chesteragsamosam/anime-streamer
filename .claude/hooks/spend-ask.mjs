// Claude Code hook (PreToolUse, Bash and PowerShell): the other half of server/spend-guard.ts.
// Anything Claude Code starts can't spend on Gemini or ElevenLabs unless it's run with --spend, and
// the guard knows Claude Code by CLAUDECODE / AI_AGENT. So a command that passes --spend, or touches
// those markers, needs your yes first: Claude Code shows you the command and asks.
import { readFileSync } from "node:fs";

let command = "";
try {
  command = String(JSON.parse(readFileSync(0, "utf8"))?.tool_input?.command ?? "");
} catch {
  process.exit(0); // not something to judge
}

if (/--spend\b|CLAUDECODE|AI_AGENT/.test(command)) {
  const reason = /--spend\b/.test(command)
    ? "This command lets a script or the server make PAID calls (Gemini / ElevenLabs credits): --spend. Approve only if you want to pay for it."
    : "This command touches CLAUDECODE / AI_AGENT, which the spend guard uses to keep Claude Code's tests from spending money. Approve only if you meant it.";
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: reason } }),
  );
}
