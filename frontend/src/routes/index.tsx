import { createFileRoute, Link } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { useCurrentUser } from "@/lib/role-context";
import { tasks, projectMap, isOverdue, memberMap } from "@/lib/mock";
import { StatusBadge, PriorityBadge, ProgressBar } from "@/components/status";
import { Avatar } from "@/components/avatar";
import { Card, Button, Input, Empty, Typography, Tag, Collapsible } from "@douyinfe/semi-ui";
import { feishuModal, feishuToast } from "@/lib/feishu-ui";
import {
  IconUpload,
  IconExternalOpen,
  IconFile,
  IconCalendar,
  IconAlertCircle,
} from "@douyinfe/semi-icons";
import { useMemo, useState } from "react";

const { Title, Text } = Typography;

export const Route = createFileRoute("/")({
  component: PersonalDashboard,
});

function PersonalDashboard() {
  const { currentUserId } = useCurrentUser();
  const my = useMemo(() => tasks.filter((t) => t.assigneeId === currentUserId), [currentUserId]);

  const stats = useMemo(() => {
    const total = my.length;
    const done = my.filter((t) => t.status === "done").length;
    const doing = my.filter((t) => t.status === "doing").length;
    const overdue = my.filter((t) => isOverdue(t.dueDate, t.status)).length;
    return { total, done, doing, overdue };
  }, [my]);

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

        <Card
          title="近期任务"
          headerExtraContent={
            <Text type="tertiary" size="small">
              按截止时间排序
            </Text>
          }
          style={{ borderRadius: 8 }}
        >
          {my.length === 0 ? (
            <Empty description="暂无分配给你的任务" />
          ) : (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {my
                .slice()
                .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
                .map((t) => (
                  <TaskRow key={t.id} task={t} />
                ))}
            </div>
          )}
        </Card>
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

function TaskRow({ task }: { task: (typeof tasks)[number] }) {
  const [open, setOpen] = useState(false);
  const overdue = isOverdue(task.dueDate, task.status);
  const project = projectMap[task.projectId];
  const contact = task.contactId ? memberMap[task.contactId] : null;

  return (
    <div
      style={{
        borderBottom: "1px solid var(--semi-color-border)",
        padding: "10px 0",
      }}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "6fr 2fr 2fr 1fr 1fr",
          gap: 12,
          alignItems: "center",
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <PriorityBadge p={task.priority} />
            <Text
              strong
              style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
            >
              {task.title}
            </Text>
          </div>
          <div style={{ marginTop: 4, display: "flex", alignItems: "center", gap: 10 }}>
            <Link
              to="/projects/$projectId"
              params={{ projectId: project.id }}
              style={{ fontSize: 11, color: "var(--semi-color-text-2)" }}
            >
              {project.code} · {project.name}
            </Link>
            {task.prdLink && (
              <a
                href={task.prdLink}
                target="_blank"
                rel="noreferrer"
                style={{
                  fontSize: 11,
                  color: "var(--semi-color-text-2)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                <IconFile size="small" /> PRD
              </a>
            )}
            {task.kbLink && (
              <a
                href={task.kbLink}
                target="_blank"
                rel="noreferrer"
                style={{
                  fontSize: 11,
                  color: "var(--semi-color-text-2)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                <IconExternalOpen size="small" /> 知识库
              </a>
            )}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <IconCalendar size="small" style={{ color: "var(--semi-color-text-2)" }} />
          <Text
            size="small"
            style={{
              color: overdue ? "var(--semi-color-danger)" : undefined,
              fontWeight: overdue ? 600 : undefined,
            }}
          >
            {task.dueDate}
          </Text>
          {overdue && (
            <IconAlertCircle size="small" style={{ color: "var(--semi-color-danger)" }} />
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {contact ? (
            <>
              <Avatar userId={contact.id} size="small" />
              <Text type="tertiary" size="small">
                对接 {contact.name}
              </Text>
            </>
          ) : (
            <Text type="tertiary" size="small">
              —
            </Text>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <ProgressBar value={task.progress} />
          <Text
            type="tertiary"
            size="small"
            style={{ fontVariantNumeric: "tabular-nums", width: 32, textAlign: "right" }}
          >
            {task.progress}%
          </Text>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6 }}>
          <StatusBadge status={task.status} overdue={overdue} />
          <Button
            size="small"
            icon={<IconUpload size="small" />}
            onClick={() => setOpen((v) => !v)}
          >
            交付
          </Button>
        </div>
      </div>
      <Collapsible isOpen={open}>
        <div style={{ paddingTop: 8 }}>
          <DeliverPanel task={task} />
        </div>
      </Collapsible>
    </div>
  );
}

function DeliverPanel({ task }: { task: (typeof tasks)[number] }) {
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
          const result = await feishuModal("提交交付物", "确认提交此交付物？", [
            { text: "取消" },
            { text: "提交", color: "#1456f0" },
          ]);
          if (result.confirm) {
            await feishuToast("交付物已提交", "success");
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
