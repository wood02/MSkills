import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { SkillGroupSwitcher } from "@/components/skills/SkillGroupSwitcher";
import { server } from "../msw/server";

describe("SkillGroupSwitcher", () => {
  it("keeps the explicitly selected group when two groups contain the same skills", async () => {
    let current = "a";
    const applied: string[] = [];
    server.use(
      http.post("http://tauri.local/list_skill_groups", () =>
        HttpResponse.json([
          {
            id: "a",
            name: "Group A",
            skills: ["local:a"],
            appSkills: { claude: ["local:a"], codex: ["local:a"] },
          },
          {
            id: "b",
            name: "Group B",
            skills: ["local:a"],
            appSkills: { claude: ["local:a"], codex: [] },
          },
        ]),
      ),
      http.post("http://tauri.local/get_current_skill_group", () =>
        HttpResponse.json(current),
      ),
      http.post("http://tauri.local/get_installed_skills", () =>
        HttpResponse.json([
          {
            id: "local:a",
            name: "a",
            directory: "a",
            installedAt: 1,
            apps: { codex: true },
          },
        ]),
      ),
      http.post("http://tauri.local/apply_skill_group", async ({ request }) => {
        current = ((await request.json()) as { id: string }).id;
        applied.push(current);
        return HttpResponse.json([]);
      }),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const view = render(
      <QueryClientProvider client={client}>
        <SkillGroupSwitcher />
      </QueryClientProvider>,
    );
    const trigger = await screen.findByRole("combobox", {
      name: "skills.group.ariaLabel",
    });
    await waitFor(() => expect(trigger).toHaveTextContent("Group A"));
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByText("Group B"));
    await waitFor(() => expect(applied).toEqual(["b"]));
    await waitFor(() => expect(trigger).toHaveTextContent("Group B"));
    view.unmount();
    render(
      <QueryClientProvider client={client}>
        <SkillGroupSwitcher />
      </QueryClientProvider>,
    );
    expect(
      await screen.findByRole("combobox", { name: "skills.group.ariaLabel" }),
    ).toHaveTextContent("Group B");
    client.clear();
  });

  it("does not guess a current group from the enabled set before one has been selected", async () => {
    server.use(
      http.post("http://tauri.local/list_skill_groups", () =>
        HttpResponse.json([
          { id: "a", name: "Group A", skills: [], appSkills: {} },
        ]),
      ),
      http.post("http://tauri.local/get_current_skill_group", () =>
        HttpResponse.json(null),
      ),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <SkillGroupSwitcher />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(client.getQueryData(["skillGroups"])).toBeDefined(),
    );
    expect(
      screen.getByRole("combobox", { name: "skills.group.ariaLabel" }),
    ).toHaveTextContent("skills.group.none");
    client.clear();
  });

  it("edits independent per-agent skill toggles in the manage dialog", async () => {
    let savedAppSkills: Record<string, string[]> = {};
    server.use(
      http.post("http://tauri.local/list_skill_groups", () =>
        HttpResponse.json([
          {
            id: "a",
            name: "Frontend",
            skills: ["local:a"],
            appSkills: { claude: ["local:a"], codex: [] },
          },
        ]),
      ),
      http.post("http://tauri.local/get_current_skill_group", () =>
        HttpResponse.json("a"),
      ),
      http.post("http://tauri.local/get_installed_skills", () =>
        HttpResponse.json([
          {
            id: "local:a",
            name: "Alpha",
            directory: "alpha",
            installedAt: 1,
            updatedAt: 1,
            apps: { claude: true, codex: false },
          },
          {
            id: "local:b",
            name: "Beta",
            directory: "beta",
            installedAt: 2,
            updatedAt: 2,
            apps: { claude: false, codex: true },
          },
        ]),
      ),
      http.post(
        "http://tauri.local/update_skill_group_skills",
        async ({ request }) => {
          const body = (await request.json()) as {
            id: string;
            appSkills: Record<string, string[]>;
          };
          savedAppSkills = body.appSkills;
          return HttpResponse.json({
            id: body.id,
            name: "Frontend",
            skills: ["local:a", "local:b"],
            appSkills: body.appSkills,
          });
        },
      ),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <SkillGroupSwitcher appIds={["claude", "codex"]} />
      </QueryClientProvider>,
    );
    const trigger = await screen.findByRole("combobox", {
      name: "skills.group.ariaLabel",
    });
    await waitFor(() => expect(trigger).toHaveTextContent("Frontend"));
    fireEvent.click(trigger);

    fireEvent.click(await screen.findByText("skills.group.manage"));
    fireEvent.click(
      await screen.findByRole("button", { name: "skills.group.editMembers" }),
    );

    // Enable Beta ONLY for Codex (not Claude)
    const codexButtons = await screen.findAllByRole("button", {
      name: "Codex",
    });
    expect(codexButtons).toHaveLength(2);
    // Alpha is index 0, Beta is index 1
    fireEvent.click(codexButtons[1]);
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => {
      expect(savedAppSkills.claude).toEqual(["local:a"]);
      expect(savedAppSkills.codex).toEqual(["local:b"]);
    });
    client.clear();
  });
});
