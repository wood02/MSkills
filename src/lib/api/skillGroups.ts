import { invoke } from "@tauri-apps/api/core";
import type { AppId } from "./types";

/** 技能组：整套多 Agent 的 Skill 启用配置快照（后端 skill_groups 表） */
export interface SkillGroup {
  id: string;
  name: string;
  /** 所有 Agent 启用技能的去重并集（兼容项目部署与计数） */
  skills: string[];
  /** 各 Agent 独立的技能启用列表 */
  appSkills?: Partial<Record<AppId, string[]>>;
  createdAt?: number;
}

export const skillGroupsApi = {
  async getCurrent(app?: AppId): Promise<string | null> {
    return await invoke("get_current_skill_group", app ? { app } : {});
  },

  async list(): Promise<SkillGroup[]> {
    return await invoke("list_skill_groups");
  },

  /** 用当前所有 Agent（或指定单个 app）的 Skill 启用状态新建技能组 */
  async create(name: string, app?: AppId): Promise<SkillGroup> {
    return await invoke("create_skill_group", app ? { name, app } : { name });
  },

  async rename(id: string, name: string): Promise<SkillGroup> {
    return await invoke("rename_skill_group", { id, name });
  },

  /** 更新技能组中各 Agent 的 Skill 配置矩阵 */
  async updateAppSkills(
    id: string,
    appSkills: Record<string, string[]>,
  ): Promise<SkillGroup> {
    return await invoke("update_skill_group_skills", { id, appSkills });
  },

  async delete(id: string): Promise<void> {
    return await invoke("delete_skill_group", { id });
  },

  /** 将技能组应用到全部 Agent（或指定单个 app），返回 warnings（best-effort） */
  async apply(id: string, app?: AppId): Promise<string[]> {
    return await invoke("apply_skill_group", app ? { id, app } : { id });
  },
};
