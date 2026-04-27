import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { useCurrentUser } from "@/lib/role-context";
import { tasks, projects, memberMap, projectMap, isOverdue } from "@/lib/mock";
import { StatusBadge, ProgressBar } from "@/components/status";
import { Card, Button, Input, Typography, Space } from "@douyinfe/semi-ui";
import { IconBolt, IconSend, IconStar, IconUser } from "@douyinfe/semi-icons";
import { useState } from "react";

const { Text } = Typography;

export const Route = createFileRoute("/bot")({
  component: BotPage,
});

interface Msg {
  role: "user" | "bot";
  text: string;
  cards?: { type: "tasks" | "project"; data: unknown }[];
}

const suggestions = [
  "我最近的任务是什么？",
  "飞书工作台 2.0 升级 项目进度",
  "我有几个逾期任务？",
  "智能机器人能力建设 还剩哪些 KR 没完成？",
];

export function BotPage() {
  const { currentUserId } = useCurrentUser();
  const [input, setInput] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([
    {
      role: "bot",
      text: "你好，我是 OKR 助理。可以问我关于你的任务、项目进度、OKR 完成情况等问题。",
    },
  ]);

  function answer(q: string): Msg {
    if (q.includes("最近") && q.includes("任务")) {
      const my = tasks
        .filter((t) => t.assigneeId === currentUserId && t.status !== "done")
        .slice(0, 5);
      return {
        role: "bot",
        text: `你最近有 ${my.length} 个进行中/待开始的任务：`,
        cards: [{ type: "tasks", data: my }],
      };
    }
    if (q.includes("逾期")) {
      const od = tasks.filter(
        (t) => t.assigneeId === currentUserId && isOverdue(t.dueDate, t.status),
      );
      return {
        role: "bot",
        text: od.length ? `你当前有 ${od.length} 个任务已逾期：` : "你目前没有逾期任务。",
        cards: od.length ? [{ type: "tasks", data: od }] : undefined,
      };
    }
    const proj = projects.find((p) => q.includes(p.name));
    if (proj) {
      const pt = tasks.filter((t) => t.projectId === proj.id);
      const avg = pt.length ? Math.round(pt.reduce((s, t) => s + t.progress, 0) / pt.length) : 0;
      return {
        role: "bot",
        text: `「${proj.name}」当前平均进度 ${avg}%，共 ${pt.length} 个任务。`,
        cards: [{ type: "project", data: { project: proj, avg, tasks: pt } }],
      };
    }
    return {
      role: "bot",
      text: "我暂时还无法回答这个问题。可以试试问问任务、逾期或某个项目的进度。",
    };
  }

  function send(q?: string) {
    const text = (q ?? input).trim();
    if (!text) return;
    setMsgs((m) => [...m, { role: "user", text }, answer(text)]);
    setInput("");
  }

  return (
    <AppShell>
      <div
        style={{
          padding: 24,
          maxWidth: 900,
          margin: "0 auto",
          height: "calc(100vh - 112px)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <header
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            paddingBottom: 16,
            borderBottom: "1px solid var(--semi-color-border)",
          }}
        >
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 8,
              background: "var(--semi-color-primary)",
              color: "#fff",
              display: "grid",
              placeItems: "center",
            }}
          >
            <IconBolt size="large" />
          </div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>OKR 助理</div>
            <Text type="tertiary" size="small">
              基于多维表格的自然语言查询 · 演示
            </Text>
          </div>
        </header>

        <div
          style={{
            flex: 1,
            overflowY: "auto",
            padding: "16px 0",
            display: "flex",
            flexDirection: "column",
            gap: 16,
          }}
        >
          {msgs.map((m, i) => (
            <div
              key={i}
              style={{
                display: "flex",
                gap: 12,
                flexDirection: m.role === "user" ? "row-reverse" : "row",
              }}
            >
              <div
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 6,
                  display: "grid",
                  placeItems: "center",
                  flexShrink: 0,
                  background:
                    m.role === "user" ? "var(--semi-color-accent)" : "var(--semi-color-primary)",
                  color: m.role === "user" ? "var(--semi-color-accent-foreground)" : "#fff",
                }}
              >
                {m.role === "user" ? <IconUser size="default" /> : <IconBolt size="default" />}
              </div>
              <div
                style={{
                  maxWidth: "80%",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  alignItems: m.role === "user" ? "flex-end" : "flex-start",
                }}
              >
                <div
                  style={{
                    padding: "8px 12px",
                    borderRadius: 8,
                    fontSize: 14,
                    background:
                      m.role === "user" ? "var(--semi-color-primary)" : "var(--semi-color-bg-1)",
                    color: m.role === "user" ? "#fff" : "var(--semi-color-text-0)",
                    border: m.role === "user" ? "none" : "1px solid var(--semi-color-border)",
                  }}
                >
                  {m.text}
                </div>
                {m.cards?.map((c, ci) => (
                  <BotCard key={ci} card={c} />
                ))}
              </div>
            </div>
          ))}
        </div>

        <div
          style={{
            borderTop: "1px solid var(--semi-color-border)",
            paddingTop: 12,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {suggestions.map((s) => (
              <Button
                key={s}
                size="small"
                theme="light"
                icon={<IconStar size="small" />}
                onClick={() => send(s)}
                style={{ fontSize: 11, borderRadius: 16 }}
              >
                {s}
              </Button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
            style={{ display: "flex", gap: 8 }}
          >
            <Input
              value={input}
              onChange={setInput}
              placeholder="向助理提问，例如：我最近的任务是什么？"
              style={{ flex: 1 }}
            />
            <Button theme="solid" type="primary" icon={<IconSend />} onClick={() => send()}>
              发送
            </Button>
          </form>
        </div>
      </div>
    </AppShell>
  );
}

function BotCard({ card }: { card: { type: "tasks" | "project"; data: unknown } }) {
  if (card.type === "tasks") {
    const list = card.data as typeof tasks;
    return (
      <Card style={{ borderRadius: 8, padding: 0 }} bodyStyle={{ padding: 0 }}>
        {list.map((t) => {
          const overdue = isOverdue(t.dueDate, t.status);
          return (
            <div
              key={t.id}
              style={{
                padding: "8px 12px",
                borderBottom: "1px solid var(--semi-color-border)",
                display: "flex",
                alignItems: "center",
                gap: 12,
                fontSize: 14,
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontWeight: 500,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {t.title}
                </div>
                <Text type="tertiary" size="small" style={{ marginTop: 2, display: "block" }}>
                  {projectMap[t.projectId].name} · 截止 {t.dueDate}
                </Text>
              </div>
              <div style={{ width: 80 }}>
                <ProgressBar value={t.progress} />
              </div>
              <StatusBadge status={t.status} overdue={overdue} />
            </div>
          );
        })}
      </Card>
    );
  }
  const {
    project,
    avg,
    tasks: pt,
  } = card.data as { project: (typeof projects)[number]; avg: number; tasks: typeof tasks };
  return (
    <Card style={{ borderRadius: 8 }} bodyStyle={{ padding: 12 }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
        <div style={{ minWidth: 0 }}>
          <Text type="tertiary" size="small" style={{ fontFamily: "monospace" }}>
            {project.code}
          </Text>
          <div style={{ fontWeight: 500, fontSize: 14, marginTop: 2 }}>{project.name}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div
            style={{
              fontSize: 24,
              fontWeight: 600,
              color: "var(--semi-color-primary)",
              fontVariantNumeric: "tabular-nums",
              letterSpacing: "-0.02em",
            }}
          >
            {avg}%
          </div>
        </div>
      </div>
      <div style={{ marginTop: 8 }}>
        <ProgressBar value={avg} />
      </div>
      <Text type="tertiary" size="small" style={{ marginTop: 8, display: "block" }}>
        负责人 {memberMap[project.ownerId].name} · {pt.length} 个任务
      </Text>
    </Card>
  );
}
