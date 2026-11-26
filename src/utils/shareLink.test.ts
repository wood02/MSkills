import { describe, expect, it } from "vitest";
import {
  applyMcpPlaceholders,
  buildShareUrl,
  extractDeeplinkFromText,
  extractMcpPlaceholders,
  hasPendingPlaceholders,
  redactMcpSpec,
} from "./shareLink";
import type { McpServer } from "@/types";

describe("shareLink utilities", () => {
  it("redacts sensitive env keys, headers, inline args, url params, and local user paths", () => {
    const { redactedSpec, redactions } = redactMcpSpec("apifox", {
      type: "stdio",
      command: "/Users/w_ood/.local/bin/rea-mcp",
      cwd: "/Users/w_ood/WORK/project",
      args: ["--token=secret123", "/Users/w_ood/docs/spec.json"],
      url: "https://user:pass@api.example.com/mcp?access_token=abc999",
      env: {
        APIFOX_ACCESS_TOKEN: "APS-real-secret-value",
        NORMAL_FLAG: "true",
      },
      headers: {
        Authorization: "Bearer sk-12345",
      },
    });

    expect(redactedSpec.command).toBe("<LOCAL_PATH>/rea-mcp");
    expect(redactedSpec.cwd).toBe("<LOCAL_PATH>");
    expect(redactedSpec.args).toEqual([
      "--token=<YOUR_TOKEN>",
      "<LOCAL_PATH>/spec.json",
    ]);
    expect(redactedSpec.url).toBe(
      "https://<YOUR_CREDENTIALS>@api.example.com/mcp?access_token=<YOUR_TOKEN>",
    );
    expect(redactedSpec.env?.APIFOX_ACCESS_TOKEN).toBe(
      "<YOUR_APIFOX_ACCESS_TOKEN>",
    );
    expect(redactedSpec.env?.NORMAL_FLAG).toBe("true");
    expect(redactedSpec.headers?.Authorization).toBe(
      "Bearer <YOUR_AUTHORIZATION>",
    );
    expect(redactions.length).toBeGreaterThanOrEqual(6);
  });

  it("extracts and applies placeholders while preserving unfilled ones", () => {
    const { redactedSpec } = redactMcpSpec("apifox", {
      type: "stdio",
      command: "/Users/alice/bin/mcp-bin",
      env: {
        API_KEY: "real-key",
      },
      headers: {
        Authorization: "Bearer real-jwt",
      },
    });

    const fields = extractMcpPlaceholders("apifox", redactedSpec);
    expect(fields.map((f) => f.location)).toEqual(["command", "env", "header"]);

    const applied = applyMcpPlaceholders("apifox", redactedSpec, {
      "apifox:command:command": "/opt/homebrew/bin/mcp-bin",
      "apifox:env:API_KEY": "my-new-key",
      // leave header blank to verify it remains pending
    });

    expect(applied.command).toBe("/opt/homebrew/bin/mcp-bin");
    expect(applied.env?.API_KEY).toBe("my-new-key");
    expect(applied.headers?.Authorization).toBe("Bearer <YOUR_AUTHORIZATION>");

    const server: McpServer = {
      id: "apifox",
      name: "apifox",
      server: applied,
      apps: {
        claude: true,
        codex: false,
        gemini: false,
        opencode: false,
        openclaw: false,
        hermes: false,
      },
    };
    expect(hasPendingPlaceholders(server)).toBe(true);
  });

  it("picks minimal single-resource protocols and bundle protocol automatically", async () => {
    const skillOnly = await buildShareUrl({
      skills: [
        {
          id: "s1",
          name: "impeccable",
          repoOwner: "pbakaus",
          repoName: "impeccable",
          repoBranch: "main",
          directory: "impeccable",
          apps: ["claude", "antigravity"],
        },
      ],
      mcps: [],
      prompts: [],
      note: "Try this",
    });
    expect(skillOnly.resource).toBe("skill");
    expect(skillOnly.url).toContain("resource=skill");
    expect(skillOnly.url).toContain("install=true");

    const promptOnly = await buildShareUrl({
      skills: [],
      mcps: [],
      prompts: [
        {
          key: "claude:p1",
          id: "p1",
          app: "claude",
          name: "Rule",
          content: "# Hello",
        },
      ],
    });
    expect(promptOnly.resource).toBe("prompt");
    expect(promptOnly.url).toContain("enabled=false");

    const bundle = await buildShareUrl({
      skills: [
        {
          id: "s1",
          name: "impeccable",
          repoOwner: "pbakaus",
          repoName: "impeccable",
          repoBranch: "main",
          directory: "impeccable",
          apps: ["claude"],
        },
      ],
      mcps: [
        {
          id: "m1",
          name: "m1",
          server: {
            type: "stdio",
            command: "npx",
            env: { API_TOKEN: "secret" },
          },
          apps: ["claude"],
        },
      ],
      prompts: [],
      note: "Fill API_TOKEN",
    });
    expect(bundle.resource).toBe("bundle");
    expect(bundle.url).toMatch(
      /^mskills:\/\/v1\/import\?resource=bundle&v=2&data=/,
    );
    expect(bundle.redactions).toHaveLength(1);
  });

  it("extracts mskills:// links cleanly from chat messages", () => {
    const msg =
      "兄弟们复制这个：（mskills://v1/import?resource=mcp&apps=claude&config=abc123==），直接贴进 MSkills 就行！";
    expect(extractDeeplinkFromText(msg)).toBe(
      "mskills://v1/import?resource=mcp&apps=claude&config=abc123==",
    );
    expect(extractDeeplinkFromText("没有链接的文本")).toBeNull();
  });
});
