import path from "node:path";

function normalized(value) {
  const abs = path.resolve(String(value || ""));
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

function samePath(a, b) {
  return normalized(a) === normalized(b);
}

/**
 * 把清单里的模板对账到 agents 模块。
 *
 * 语义：
 *   - 已播种过的项目被用户删掉后不复活（meta.seededAgents）；
 *   - 清单里的路径/显示名变了，已登记的 Agent 跟着更新，不再沿用旧路径；
 *   - 用户改过名字的 Agent 不被模板名覆盖；
 *   - register:false（单人模式）误注册且没有被流程引用时清理掉。
 *
 * 这里只决定"要变成什么样"，真正的 Agent 增删改走 agents api。
 */
export async function reconcileAgents({ templates, agents, flows, meta } = {}) {
  if (!Array.isArray(templates)) throw new Error("reconcileAgents 需要 templates 数组");
  if (!agents || typeof agents.list !== "function") throw new Error("reconcileAgents 需要 agents api");
  if (!flows || typeof flows.referencedAgentIds !== "function") {
    throw new Error("reconcileAgents 需要 flows api");
  }
  if (!meta || typeof meta !== "object") throw new Error("reconcileAgents 需要 meta 切片");

  meta.seededAgents = Array.isArray(meta.seededAgents) ? meta.seededAgents : [];
  const seeded = new Set(meta.seededAgents);
  const referenced = flows.referencedAgentIds();
  const report = { added: [], updated: [], removed: [], skipped: [] };
  let changed = false;

  // 旧数据没有 templateKey：按路径补上，后面才能按项目对账。
  for (const agent of [...agents.list()]) {
    if (agent.templateKey) continue;
    const match = templates.find(
      (template) => template.register !== false && samePath(template.projectPath, agent.projectPath),
    );
    if (!match) continue;
    const patch = { templateKey: match.project };
    if (agent.name === match.name) patch.templateName = match.name;
    await agents.updateFromTemplate(agent.id, patch);
    report.updated.push({ project: match.project, reason: "补登记" });
    changed = true;
  }

  // register:false 的项目不注册成可拖拽 Agent。
  for (const template of templates.filter((item) => item.register === false)) {
    for (const agent of [...agents.list()]) {
      const matches =
        agent.templateKey === template.project || samePath(agent.projectPath, template.projectPath);
      if (!matches) continue;
      if (referenced.has(agent.id)) {
        report.skipped.push({ project: template.project, reason: "被流程引用，保留" });
        continue;
      }
      if (!seeded.has(template.project) && agent.templateKey !== template.project) {
        report.skipped.push({ project: template.project, reason: "不是模板登记的 Agent，保留" });
        continue;
      }
      await agents.remove(agent.id);
      report.removed.push({ project: template.project, agentId: agent.id });
      changed = true;
    }
  }

  for (const template of templates.filter((item) => item.register !== false)) {
    let agent = agents.list().find((item) => item.templateKey === template.project);
    if (!agent) {
      agent = agents.list().find(
        (item) => !item.templateKey && samePath(item.projectPath, template.projectPath),
      );
      if (agent) {
        const patch = { templateKey: template.project };
        if (agent.name === template.name) patch.templateName = template.name;
        agent = await agents.updateFromTemplate(agent.id, patch);
        report.updated.push({ project: template.project, reason: "补登记" });
        changed = true;
      }
    }

    if (agent) {
      const nextPath = path.resolve(template.projectPath);
      const patch = {};
      if (!samePath(agent.projectPath, nextPath)) {
        const previous = agent.projectPath;
        patch.projectPath = nextPath;
        report.updated.push({
          project: template.project,
          reason: "路径更新",
          from: previous,
          to: nextPath,
        });
      }

      if (
        agent.templateName &&
        agent.name === agent.templateName &&
        agent.name !== template.name
      ) {
        patch.name = template.name;
        patch.templateName = template.name;
        report.updated.push({ project: template.project, reason: "名称更新" });
      } else if (!agent.templateName && agent.name === template.name) {
        patch.templateName = template.name;
      }

      if (Object.keys(patch).length) {
        await agents.updateFromTemplate(agent.id, patch);
        changed = true;
      }

      if (!seeded.has(template.project)) {
        seeded.add(template.project);
        meta.seededAgents.push(template.project);
        changed = true;
      }
      continue;
    }

    if (seeded.has(template.project)) {
      report.skipped.push({ project: template.project, reason: "用户已删除，不复活" });
      continue;
    }

    await agents.addFromTemplate({
      templateKey: template.project,
      templateName: template.name,
      name: template.name,
      projectPath: path.resolve(template.projectPath),
    });
    seeded.add(template.project);
    meta.seededAgents.push(template.project);
    report.added.push({ project: template.project });
    changed = true;
  }

  return { changed, report };
}

/** 兼容旧调用：只关心有没有变化。 */
export async function seedAgents(deps) {
  return (await reconcileAgents(deps)).changed;
}
