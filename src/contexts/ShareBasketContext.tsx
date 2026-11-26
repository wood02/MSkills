import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import type { InstalledSkill } from "@/lib/api/skills";
import type { Prompt } from "@/lib/api/prompts";
import type { AppId } from "@/lib/api/types";
import type { McpServer } from "@/types";
import {
  type ShareableMcp,
  type ShareablePrompt,
  type ShareableSkill,
  toShareableMcp,
  toShareableSkill,
} from "@/utils/shareLink";

export function isLocalShareSkill(skill: InstalledSkill): boolean {
  return !skill.repoOwner?.trim() && !skill.repoName?.trim();
}

type LocalShareSkill = Pick<InstalledSkill, "id" | "name">;

interface ShareBasketContextValue {
  isOpen: boolean;
  isLocalShare: boolean;
  localSkills: LocalShareSkill[];
  skills: ShareableSkill[];
  mcps: ShareableMcp[];
  prompts: ShareablePrompt[];
  note: string;
  totalCount: number;
  openBasket: () => void;
  openLocalBasket: () => void;
  closeBasket: () => void;
  toggleBasket: () => void;
  setNote: (note: string) => void;
  clearAll: () => void;
  isSkillSelected: (id: string) => boolean;
  isMcpSelected: (id: string) => boolean;
  isPromptSelected: (app: AppId, id: string) => boolean;
  toggleSkill: (skill: InstalledSkill) => void;
  addAndOpenSkill: (skill: InstalledSkill) => void;
  toggleMcp: (id: string, server: McpServer) => void;
  addAndOpenMcp: (id: string, server: McpServer) => void;
  togglePrompt: (app: AppId, prompt: Prompt) => void;
  addAndOpenPrompt: (app: AppId, prompt: Prompt) => void;
  removeSkill: (id: string) => void;
  removeMcp: (id: string) => void;
  removePrompt: (key: string) => void;
  selectAllSkills: (skills: InstalledSkill[]) => void;
  deselectSkills: (ids: string[]) => void;
  selectAllMcps: (entries: Array<[string, McpServer]>) => void;
  deselectMcps: (ids: string[]) => void;
  selectAllPrompts: (app: AppId, prompts: Prompt[]) => void;
  deselectPrompts: (app: AppId, ids: string[]) => void;
}

const ShareBasketContext = createContext<ShareBasketContextValue | null>(null);

export function ShareBasketProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [mode, setMode] = useState<"link" | "local" | null>(null);
  const isOpen = mode !== null;
  const isLocalShare = mode === "local";
  const [localSkills, setLocalSkills] = useState<LocalShareSkill[]>([]);
  const [skills, setSkills] = useState<ShareableSkill[]>([]);
  const [mcps, setMcps] = useState<ShareableMcp[]>([]);
  const [prompts, setPrompts] = useState<ShareablePrompt[]>([]);
  const [note, setNote] = useState("");

  const openBasket = useCallback(() => setMode("link"), []);
  const openLocalBasket = useCallback(() => setMode("local"), []);
  const closeBasket = useCallback(() => setMode(null), []);
  const toggleBasket = useCallback(
    () => setMode((v) => (v ? null : "link")),
    [],
  );

  const clearAll = useCallback(() => {
    if (isLocalShare) {
      setLocalSkills([]);
      return;
    }
    setSkills([]);
    setMcps([]);
    setPrompts([]);
    setNote("");
  }, [isLocalShare]);

  const isSkillSelected = useCallback(
    (id: string) =>
      (isLocalShare ? localSkills : skills).some((s) => s.id === id),
    [isLocalShare, localSkills, skills],
  );
  const isMcpSelected = useCallback(
    (id: string) => mcps.some((m) => m.id === id),
    [mcps],
  );
  const isPromptSelected = useCallback(
    (app: AppId, id: string) => prompts.some((p) => p.key === `${app}:${id}`),
    [prompts],
  );

  const toggleSkill = useCallback(
    (skill: InstalledSkill) => {
      if (isLocalShare) {
        if (!isLocalShareSkill(skill)) return;
        const { id, name } = skill;
        setLocalSkills((prev) =>
          prev.some((item) => item.id === id)
            ? prev.filter((item) => item.id !== id)
            : [...prev, { id, name }],
        );
        return;
      }
      const shareable = toShareableSkill(skill);
      if (!shareable) return;
      setSkills((prev) =>
        prev.some((item) => item.id === shareable.id)
          ? prev.filter((item) => item.id !== shareable.id)
          : [...prev, shareable],
      );
    },
    [isLocalShare],
  );

  const addAndOpenSkill = useCallback((skill: InstalledSkill) => {
    if (isLocalShareSkill(skill)) {
      const { id, name } = skill;
      setLocalSkills((prev) =>
        prev.some((item) => item.id === id) ? prev : [...prev, { id, name }],
      );
      setMode("local");
      return;
    }
    const shareable = toShareableSkill(skill);
    if (!shareable) return;
    setSkills((prev) =>
      prev.some((item) => item.id === shareable.id)
        ? prev
        : [...prev, shareable],
    );
    setMode("link");
  }, []);

  const toggleMcp = useCallback((id: string, server: McpServer) => {
    const shareable = toShareableMcp(id, server);
    setMcps((prev) =>
      prev.some((item) => item.id === id)
        ? prev.filter((item) => item.id !== id)
        : [...prev, shareable],
    );
  }, []);

  const addAndOpenMcp = useCallback((id: string, server: McpServer) => {
    const shareable = toShareableMcp(id, server);
    setMcps((prev) =>
      prev.some((item) => item.id === id) ? prev : [...prev, shareable],
    );
    setMode("link");
  }, []);

  const togglePrompt = useCallback((app: AppId, prompt: Prompt) => {
    const key = `${app}:${prompt.id}`;
    setPrompts((prev) =>
      prev.some((item) => item.key === key)
        ? prev.filter((item) => item.key !== key)
        : [
            ...prev,
            {
              key,
              id: prompt.id,
              app,
              name: prompt.name,
              content: prompt.content,
              description: prompt.description,
            },
          ],
    );
  }, []);

  const addAndOpenPrompt = useCallback((app: AppId, prompt: Prompt) => {
    const key = `${app}:${prompt.id}`;
    setPrompts((prev) =>
      prev.some((item) => item.key === key)
        ? prev
        : [
            ...prev,
            {
              key,
              id: prompt.id,
              app,
              name: prompt.name,
              content: prompt.content,
              description: prompt.description,
            },
          ],
    );
    setMode("link");
  }, []);

  const removeSkill = useCallback(
    (id: string) => {
      if (isLocalShare) {
        setLocalSkills((prev) => prev.filter((s) => s.id !== id));
        return;
      }
      setSkills((prev) => prev.filter((s) => s.id !== id));
    },
    [isLocalShare],
  );

  const removeMcp = useCallback((id: string) => {
    setMcps((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const removePrompt = useCallback((key: string) => {
    setPrompts((prev) => prev.filter((p) => p.key !== key));
  }, []);

  const selectAllSkills = useCallback(
    (items: InstalledSkill[]) => {
      if (isLocalShare) {
        setLocalSkills((prev) => {
          const map = new Map(prev.map((s) => [s.id, s]));
          for (const skill of items) {
            const { id, name } = skill;
            if (isLocalShareSkill(skill) && !map.has(id))
              map.set(id, { id, name });
          }
          return [...map.values()];
        });
        return;
      }
      const shareables = items
        .map(toShareableSkill)
        .filter((item): item is ShareableSkill => item !== null);
      setSkills((prev) => {
        const map = new Map(prev.map((s) => [s.id, s]));
        for (const item of shareables) {
          if (!map.has(item.id)) map.set(item.id, item);
        }
        return [...map.values()];
      });
    },
    [isLocalShare],
  );

  const deselectSkills = useCallback(
    (ids: string[]) => {
      const drop = new Set(ids);
      if (isLocalShare) {
        setLocalSkills((prev) => prev.filter((s) => !drop.has(s.id)));
      } else {
        setSkills((prev) => prev.filter((s) => !drop.has(s.id)));
      }
    },
    [isLocalShare],
  );

  const selectAllMcps = useCallback((entries: Array<[string, McpServer]>) => {
    setMcps((prev) => {
      const map = new Map(prev.map((m) => [m.id, m]));
      for (const [id, server] of entries) {
        if (!map.has(id)) map.set(id, toShareableMcp(id, server));
      }
      return [...map.values()];
    });
  }, []);

  const deselectMcps = useCallback((ids: string[]) => {
    const drop = new Set(ids);
    setMcps((prev) => prev.filter((m) => !drop.has(m.id)));
  }, []);

  const selectAllPrompts = useCallback((app: AppId, items: Prompt[]) => {
    setPrompts((prev) => {
      const map = new Map(prev.map((p) => [p.key, p]));
      for (const prompt of items) {
        const key = `${app}:${prompt.id}`;
        if (!map.has(key)) {
          map.set(key, {
            key,
            id: prompt.id,
            app,
            name: prompt.name,
            content: prompt.content,
            description: prompt.description,
          });
        }
      }
      return [...map.values()];
    });
  }, []);

  const deselectPrompts = useCallback((app: AppId, ids: string[]) => {
    const drop = new Set(ids.map((id) => `${app}:${id}`));
    setPrompts((prev) => prev.filter((p) => !drop.has(p.key)));
  }, []);

  const value = useMemo<ShareBasketContextValue>(
    () => ({
      isOpen,
      isLocalShare,
      localSkills,
      skills,
      mcps,
      prompts,
      note,
      totalCount: isLocalShare
        ? localSkills.length
        : skills.length + mcps.length + prompts.length,
      openBasket,
      openLocalBasket,
      closeBasket,
      toggleBasket,
      setNote,
      clearAll,
      isSkillSelected,
      isMcpSelected: isLocalShare ? NOOP_BASKET.isMcpSelected : isMcpSelected,
      isPromptSelected: isLocalShare
        ? NOOP_BASKET.isPromptSelected
        : isPromptSelected,
      toggleSkill,
      addAndOpenSkill,
      toggleMcp: isLocalShare ? NOOP_BASKET.toggleMcp : toggleMcp,
      addAndOpenMcp: isLocalShare ? NOOP_BASKET.addAndOpenMcp : addAndOpenMcp,
      togglePrompt: isLocalShare ? NOOP_BASKET.togglePrompt : togglePrompt,
      addAndOpenPrompt: isLocalShare
        ? NOOP_BASKET.addAndOpenPrompt
        : addAndOpenPrompt,
      removeSkill,
      removeMcp,
      removePrompt,
      selectAllSkills,
      deselectSkills,
      selectAllMcps: isLocalShare ? NOOP_BASKET.selectAllMcps : selectAllMcps,
      deselectMcps: isLocalShare ? NOOP_BASKET.deselectMcps : deselectMcps,
      selectAllPrompts: isLocalShare
        ? NOOP_BASKET.selectAllPrompts
        : selectAllPrompts,
      deselectPrompts: isLocalShare
        ? NOOP_BASKET.deselectPrompts
        : deselectPrompts,
    }),
    [
      isOpen,
      isLocalShare,
      localSkills,
      skills,
      mcps,
      prompts,
      note,
      openBasket,
      openLocalBasket,
      closeBasket,
      toggleBasket,
      clearAll,
      isSkillSelected,
      isMcpSelected,
      isPromptSelected,
      toggleSkill,
      addAndOpenSkill,
      toggleMcp,
      addAndOpenMcp,
      togglePrompt,
      addAndOpenPrompt,
      removeSkill,
      removeMcp,
      removePrompt,
      selectAllSkills,
      deselectSkills,
      selectAllMcps,
      deselectMcps,
      selectAllPrompts,
      deselectPrompts,
    ],
  );

  return (
    <ShareBasketContext.Provider value={value}>
      {children}
    </ShareBasketContext.Provider>
  );
}

const NOOP_BASKET: ShareBasketContextValue = {
  isOpen: false,
  isLocalShare: false,
  localSkills: [],
  skills: [],
  mcps: [],
  prompts: [],
  note: "",
  totalCount: 0,
  openBasket: () => {},
  openLocalBasket: () => {},
  closeBasket: () => {},
  toggleBasket: () => {},
  setNote: () => {},
  clearAll: () => {},
  isSkillSelected: () => false,
  isMcpSelected: () => false,
  isPromptSelected: () => false,
  toggleSkill: () => {},
  addAndOpenSkill: () => {},
  toggleMcp: () => {},
  addAndOpenMcp: () => {},
  togglePrompt: () => {},
  addAndOpenPrompt: () => {},
  removeSkill: () => {},
  removeMcp: () => {},
  removePrompt: () => {},
  selectAllSkills: () => {},
  deselectSkills: () => {},
  selectAllMcps: () => {},
  deselectMcps: () => {},
  selectAllPrompts: () => {},
  deselectPrompts: () => {},
};

export function useShareBasket(): ShareBasketContextValue {
  return useContext(ShareBasketContext) ?? NOOP_BASKET;
}
