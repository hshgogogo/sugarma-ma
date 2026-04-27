import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { useCurrentUser } from "@/lib/role-context";
import { TaskCard } from "@/components/task-card";
import { Card, Button, Input, Empty, Typography, Tag, Collapsible } from "@douyinfe/semi-ui";
import { feishuModal, feishuToast } from "@/lib/feishu-ui";
import { IconFile } from "@douyinfe/semi-icons";
import { useMemo, useState, useEffect } from "react";
import { fetchDashboard, submitDelivery } from "@/lib/api";
import { isOverdue, memberMap, projectMap } from "@/lib/mock";
import type { Task } from "@/lib/types";

const { Title, Text } = Typography;

export const Route = createFileRoute("/")({
  component: PersonalDashboard,
});

function PersonalDashboard() {
  const { currentUserId } = useCurrentUser();
  const [data, setData] = useState<{ stats: { total: number; done: number; doing: number; overdue: number }; tasks: Task[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchDashboard()
      .then(setData)
      .catch((err) => setError(err.message));
  }, []);

  const my = data?.tasks.filter((t) => t.assigneeId === currentUserId) ?? [];
  const stats = useMemo(() => {
    if (data?.stats) return data.stats;
    const total = my.length;
    const done = my.filter((t) => t.status === "done").length;
    const doing = my.filter((t) => t.status === "doing").length;
    const overdue = my.filter((t) => isOverdue(t.dueDate, t.status)).length;
    return { total, done, doing, overdue };
  }, [data, my]);

  if (error) {
    return (
      <AppShell>
        <div style={{ padding: 24 }}>
          <Empty description={`加载失败: ${error}`} />
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div
        style={{ padding: 24, maxWidth: 1400, display: "flex", flexDirection: "column", gap: 16 }}
      >
        <header
          style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}
        >
          <div>
            <Title heading={4} style={{ margin: 0 }}>
              我的工作台
            </Title>
            <Text type="tertiary" size="small">
              查看与我相关的任务、截止时间与交付物
            </Text>
          </div>
          <Text type="tertiary" size="small">
            数据来源：飞书多维表格 · 任务表
          </Text>
        </header>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 }}>
          <KPI label="我的任务" value={stats.total} />
          <KPI label="进行中" value={stats.doing} accent="primary" />
          <KPI label="已完成" value={stats.done} accent="done" />
          <KPI label="已逾期" value={stats.overdue} accent="overdue" />
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ fontWeight: 600, fontSize: 15 }}>近期任务</Text>
          <Text type="tertiary" size="small">
            按截止时间排序
          </Text>
        </div>
        {my.length === 0 ? (
          <Empty description="暂无分配给你的任务" />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {my
              .slice()
              .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
              .map((t) => (
                <TaskCardWrapper key={t.id} task={t} />
              ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

function KPI({
  label,
  value,
  accent,
}: {
  label: string;
  value: number;
  accent?: "primary" | "done" | "overdue";
}) {
  const color =
    accent === "primary"
      ? "var(--semi-color-primary)"
      : accent === "done"
        ? "var(--semi-color-success)"
        : accent === "overdue"
          ? "var(--semi-color-danger)"
          : "var(--semi-color-text-0)";
  return (
    <Card bodyStyle={{ padding: "12px 16px" }} style={{ borderRadius: 8 }}>
      <Text type="tertiary" size="small">
        {label}
      </Text>
      <div
        style={{
          marginTop: 4,
          fontSize: 28,
          fontWeight: 600,
          color,
          fontVariantNumeric: "tabular-nums",
          letterSpacing: "-0.02em",
        }}
      >
        {value}
      </div>
    </Card>
  );
}

function TaskCardWrapper({ task }: { task: Task }) {
  const [open, setOpen] = useState(false);
  const assignee = memberMap[task.assigneeId];
  const project = projectMap[task.projectId];

  if (!assignee || !project) return null;

  return (
    <div>
      <div style={{ cursor: "pointer" }} onClick={() => setOpen((v) => !v)}>
        <TaskCard task={task} assignee={assignee} project={project} />
      </div>
      <Collapsible isOpen={open}>
        <div style={{ paddingTop: 8 }}>
          <DeliverPanel task={task} />
        </div>
      </Collapsible>
    </div>
  );
}

function DeliverPanel({ task }: { task: Task }) {
  return (
    <Card style={{ backgroundColor: "var(--semi-color-fill-0)", borderRadius: 6 }}>
      <div>
        <Text
          type="tertiary"
          size="small"
          style={{ fontWeight: 600, marginBottom: 6, display: "block" }}
        >
          已提交交付物
        </Text>
        {task.deliveries.length === 0 ? (
          <Text type="tertiary" size="small">
            暂无交付物
          </Text>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {task.deliveries.map((d) => (
              <div
                key={d.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "6px 10px",
                  backgroundColor: "var(--semi-color-bg-1)",
                  borderRadius: 4,
                  border: "1px solid var(--semi-color-border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                  <IconFile
                    size="small"
                    style={{ color: "var(--semi-color-text-2)", flexShrink: 0 }}
                  />
                  <a
                    href={d.url}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      color: "var(--semi-color-primary)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      fontSize: 12,
                    }}
                  >
                    {d.note}
                  </a>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                  <Text type="tertiary" size="small">
                    {d.submittedAt}
                  </Text>
                  <Tag color={d.accepted ? "green" : "orange"} size="small">
                    {d.accepted ? "已验收" : "待验收"}
                  </Tag>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <form
        style={{ display: "flex", gap: 8, marginTop: 10 }}
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const urlInput = form.querySelector<HTMLInputElement>('input[placeholder*="链接"]');
          const noteInput = form.querySelector<HTMLInputElement>('input[placeholder="说明"]');
          const url = urlInput?.value ?? "";
          const note = noteInput?.value ?? "";

          if (!url) {
            await feishuToast("请输入交付物链接", "error");
            return;
          }

          const result = await feishuModal("提交交付物", "确认提交此交付物？", [
            { text: "取消" },
            { text: "提交", color: "#1456f0" },
          ]);
          if (result.confirm) {
            try {
              await submitDelivery(task.id, url, note);
              await feishuToast("交付物已提交", "success");
            } catch (err) {
              await feishuToast(`提交失败: ${err instanceof Error ? err.message : "未知错误"}`, "error");
            }
          }
        }}
      >
        <Input placeholder="粘贴交付物链接（飞书文档 / 知识库 / 附件）" style={{ flex: 1 }} />
        <Input placeholder="说明" style={{ width: 160 }} />
        <Button theme="solid" type="primary">
          提交
        </Button>
      </form>
    </Card>
  );
}
