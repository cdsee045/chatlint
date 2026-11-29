#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { recordDeterministicResult, recordSemanticResult, readGate } from "../src/gate.mjs";
import { formatLintDiagnostics, lintText } from "../src/linter.mjs";
import {
  getRuntimeFiles,
  loadRubricConfig,
  loadRulesConfig,
  PLUGIN_ROOT,
  resolveStateDir,
} from "../src/paths.mjs";
import {
  buildSemanticJudgePrompt,
  evaluateSemanticVerdict,
  runHttpSemanticJudge,
} from "../src/semantic-judge.mjs";
import {
  cherryPickDecision,
  formatCleanBrief,
  initState,
  readState,
  resetState,
  setMode,
  updateState,
} from "../src/state.mjs";

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        if (flags[key] === undefined) {
          flags[key] = next;
        } else if (Array.isArray(flags[key])) {
          flags[key].push(next);
        } else {
          flags[key] = [flags[key], next];
        }
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

function toArray(val) {
  if (val === undefined || val === true) return [];
  return Array.isArray(val) ? val : [val];
}

function readInputText(flags) {
  if (flags.file) {
    return {
      text: fs.readFileSync(path.resolve(flags.file), "utf8"),
      filePath: path.resolve(flags.file),
    };
  }
  if (typeof flags.text === "string") {
    return { text: flags.text, filePath: "" };
  }
  if (!process.stdin.isTTY) {
    return { text: fs.readFileSync(0, "utf8"), filePath: "" };
  }
  throw new Error("Provide input via --file <path>, --text <string>, or stdin.");
}

async function run() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const [command, subcommand] = positionals;

  const stateDir = resolveStateDir({
    stateDir: typeof flags["state-dir"] === "string" ? flags["state-dir"] : undefined,
    artifactDirectoryPath:
      typeof flags["artifact-dir"] === "string" ? flags["artifact-dir"] : undefined,
    conversationId:
      typeof flags["conversation-id"] === "string" ? flags["conversation-id"] : undefined,
  });

  if (!command || command === "help" || flags.help) {
    printUsage();
    return;
  }

  if (command === "doctor") {
    const rulesConfig = loadRulesConfig();
    const rubric = loadRubricConfig();
    const files = getRuntimeFiles(stateDir);
    const info = {
      ok: true,
      pluginRoot: PLUGIN_ROOT,
      nodeVersion: process.version,
      defaultMode: rulesConfig.defaultMode,
      maxStopRetries: rulesConfig.maxStopRetries,
      rulesConfigured: Object.keys(rulesConfig.rules || {}),
      rubricCriteriaCount: (rubric.criteria || []).length,
      rubricBudget: rubric.ruleBudget,
      stateDir: files.stateDir,
    };
    console.log(JSON.stringify(info, null, 2));
    return;
  }

  if (command === "state") {
    if (subcommand === "init") {
      const state = initState(stateDir, {
        conversationId: typeof flags["conversation-id"] === "string" ? flags["conversation-id"] : "default",
        mode: typeof flags.mode === "string" ? flags.mode : "fast",
      });
      console.log(JSON.stringify(state, null, 2));
      return;
    }

    if (subcommand === "read") {
      const state = readState(stateDir);
      if (flags.brief) {
        console.log(formatCleanBrief(state));
      } else {
        console.log(JSON.stringify(state, null, 2));
      }
      return;
    }

    if (subcommand === "update") {
      const updated = updateState(stateDir, {
        mode: typeof flags.mode === "string" ? flags.mode : undefined,
        coreGoal: typeof flags.goal === "string" ? flags.goal : undefined,
        currentMilestone: typeof flags.milestone === "string" ? flags.milestone : undefined,
        addConstraints: toArray(flags["add-constraint"]),
        addNonGoals: toArray(flags["add-non-goal"]),
        addDecisions: toArray(flags["add-decision"]),
      });
      console.log(JSON.stringify(updated, null, 2));
      return;
    }

    if (subcommand === "cherry-pick") {
      const decision = typeof flags.decision === "string" ? flags.decision : positionals[2];
      const updated = cherryPickDecision(stateDir, decision);
      console.log(JSON.stringify(updated, null, 2));
      return;
    }

    if (subcommand === "set-mode") {
      const mode = typeof flags.mode === "string" ? flags.mode : positionals[2];
      const updated = setMode(stateDir, mode);
      console.log(JSON.stringify(updated, null, 2));
      return;
    }

    if (subcommand === "reset") {
      const fresh = resetState(stateDir, {
        mode: typeof flags.mode === "string" ? flags.mode : "fast",
      });
      console.log(JSON.stringify(fresh, null, 2));
      return;
    }

    throw new Error(`Unknown state subcommand: "${subcommand || ""}"`);
  }

  if (command === "check") {
    const { text, filePath } = readInputText(flags);
    const state = readState(stateDir);
    const mode = typeof flags.mode === "string" ? flags.mode : state.mode || "fast";
    const rulesConfig = loadRulesConfig(
      typeof flags.config === "string" ? flags.config : undefined
    );
    const report = lintText(text, {
      mode,
      state,
      lastUserInput: typeof flags["user-input"] === "string" ? flags["user-input"] : "",
      rulesConfig,
    });

    if (!flags["no-record"]) {
      recordDeterministicResult(stateDir, { text, filePath, mode, report });
    }

    if (flags.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatLintDiagnostics(report));
    }

    if (!report.passed) {
      process.exitCode = 1;
    }
    return;
  }

  if (command === "judge-prompt") {
    const { text } = readInputText(flags);
    const state = readState(stateDir);
    const rubric = loadRubricConfig(typeof flags.rubric === "string" ? flags.rubric : undefined);
    const prompt = buildSemanticJudgePrompt({ state, draftText: text, rubric });
    console.log(prompt);
    return;
  }

  if (command === "verify-semantic") {
    const { text, filePath } = readInputText(flags);
    let rawVerdict = "";
    if (typeof flags["verdict-file"] === "string") {
      rawVerdict = fs.readFileSync(path.resolve(flags["verdict-file"]), "utf8");
    } else if (typeof flags.verdict === "string") {
      rawVerdict = flags.verdict;
    } else {
      throw new Error("Provide --verdict-file <path> or --verdict <json>.");
    }

    const rubric = loadRubricConfig(typeof flags.rubric === "string" ? flags.rubric : undefined);
    const verdict = evaluateSemanticVerdict(rawVerdict, rubric);
    recordSemanticResult(stateDir, {
      text,
      filePath,
      verdict,
      judgeMode: "subagent",
    });

    console.log(JSON.stringify(verdict, null, 2));
    if (!verdict.passed) {
      process.exitCode = 1;
    }
    return;
  }

  if (command === "judge") {
    const { text, filePath } = readInputText(flags);
    const state = readState(stateDir);
    const rubric = loadRubricConfig(typeof flags.rubric === "string" ? flags.rubric : undefined);
    const verdict = await runHttpSemanticJudge({ state, draftText: text, rubric });
    recordSemanticResult(stateDir, {
      text,
      filePath,
      verdict,
      judgeMode: "http-api",
    });

    console.log(JSON.stringify(verdict, null, 2));
    if (!verdict.passed) {
      process.exitCode = 1;
    }
    return;
  }

  if (command === "gate") {
    if (subcommand === "status" || !subcommand) {
      console.log(JSON.stringify(readGate(stateDir), null, 2));
      return;
    }
    throw new Error(`Unknown gate subcommand: "${subcommand}"`);
  }

  throw new Error(`Unknown command: "${command}"`);
}

function printUsage() {
  console.log(`chatlint v0.1.0 — Runtime architecture guard for local AI conversations

Usage:
  node scripts/cli.mjs doctor [--state-dir <dir>]
  node scripts/cli.mjs state init|read|update|cherry-pick|set-mode|reset [options]
  node scripts/cli.mjs check --file <draft.md> [--mode fast|strict] [--state-dir <dir>] [--json]
  node scripts/cli.mjs judge-prompt --file <draft.md> [--state-dir <dir>]
  node scripts/cli.mjs verify-semantic --file <draft.md> --verdict-file <v.json> [--state-dir <dir>]
  node scripts/cli.mjs judge --file <draft.md> [--state-dir <dir>]   (requires CHATLINT_JUDGE_API_URL/KEY)
  node scripts/cli.mjs gate status [--state-dir <dir>]`);
}

run().catch((err) => {
  console.error(`[chatlint error] ${err.message}`);
  process.exitCode = 2;
});
