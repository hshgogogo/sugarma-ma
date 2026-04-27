import { createFileRoute, Link } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { projects, tasks, members, memberMap, projectMap, isOverdue } from "@/lib/mock";
import { ProgressBar, StatusBadge, PriorityBadge } from "@/components/status";
import { Avatar } from "@/components/avatar";
import { useCurrentUser } from "@/lib/role-context";
import { Card, Button, Select, Table, Typography, Empty, Tag, Space } from "@douyinfe/semi-ui";
import { IconLock, IconPlus, IconEdit, IconDelete, IconDownload } from "@douyinfe/semi-icons";
import { useMemo, useState } from "react";
import type { TaskStatus } from "@/lib/types";

const { Title, Text } = Typography;

export const Route = createFileRoute("/admin")({
  component: AdminWorkbench,
});

function AdminWorkbench() {
  const { role } = useCurrentUser();
  const [project, setProject] = useState<string>("all");
  const [assignee, setAssignee] = useState<string>("all");
  const [status, setStatus] = useState<string>("all");

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      if (project !== "all" && t.projectId !== project) return false;
      if (assignee !== "all" && t.assigneeId !== assignee) return false;
      if (status !== "all" && t.status !== status) return false;
      return true;
    });
  }, [project, assignee, status]);

  const stats = useMemo(() => {
    const total = filtered.length;
    const done = filtered.filter((t) => t.status === "done").length;
    const overdue = filtered.filter((t) => isOverdue(t.dueDate, t.status)).length;
    const avg = total ? Math.round(filtered.reduce((s, t) => s + t.progress, 0) / total) : 0;
    return { total, done, overdue, avg };
  }, [filtered]);

  if (role !== "Admin") {
    return (
      <AppShell>
        <div style={{ padding: 48, textAlign: "center" }}>
          <Empty description="此页面仅管理员可访问" />
        </div>
      </AppShell>
    );
  }

  const projectColumns = [
    {
      title: "项目",
      dataIndex: "id",
      render: (_: string, p: (typeof projects)[number]) => (
        <Link
          to="/projects/$projectId"
          params={{ projectId: p.id }}
          style={{ color: "var(--semi-color-text-0)" }}
        >
          <Text type="tertiary" size="small" style={{ fontFamily: "monospace", marginRight: 6 }}>
            {p.code}
          </Text>
          {p.name}
        </Link>
      ),
    },
    {
      title: "负责人",
      dataIndex: "ownerId",
      render: (ownerId: string) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Avatar userId={ownerId} size="small" />
          <Text size="small">{memberMap[ownerId].name}</Text>
        </div>
      ),
    },
    {
      title: "任务数",
      dataIndex: "id",
      render: (id: string) => {
        const count = tasks.filter((t) => t.projectId === id).length;
        return (
          <Text size="small" style={{ fontVariantNumeric: "tabular-nums" }}>
            {count}
          </Text>
        );
      },
    },
    {
      title: "逾期",
      dataIndex: "id",
      render: (id: string) => {
        const od = tasks.filter((t) => t.projectId === id && isOverdue(t.dueDate, t.status)).length;
        return od > 0 ? (
          <Text size="small" style={{ color: "var(--semi-color-danger)", fontWeight: 600 }}>
            {od}
          </Text>
        ) : (
          <Text type="tertiary" size="small">
            0
          </Text>
        );
      },
    },
    {
      title: "进度",
      dataIndex: "id",
      render: (id: string) => {
        const pt = tasks.filter((t) => t.projectId === id);
        const avg = pt.length ? Math.round(pt.reduce((s, t) => s + t.progress, 0) / pt.length) : 0;
        return (
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <ProgressBar value={avg} />
            <Text
              size="small"
              style={{ fontVariantNumeric: "tabular-nums", width: 32, textAlign: "right" }}
            >
              {avg}%
            </Text>
          </div>
        );
      },
    },
    {
      title: "状态",
      dataIndex: "status",
      render: (status: string) => {
        const label = status === "active" ? "进行中" : status === "paused" ? "已暂停" : "已归档";
        const color = status === "active" ? "green" : status === "paused" ? "orange" : "grey";
        return (
          <Tag color={color} size="small">
            {label}
          </Tag>
        );
      },
    },
    {
      title: "",
      dataIndex: "id",
      render: () => (
        <Space>
          <Button icon={<IconEdit />} theme="borderless" size="small" />
          <Button icon={<IconDelete />} theme="borderless" size="small" type="danger" />
        </Space>
      ),
    },
  ];

  const taskColumns = [
    {
      title: "任务",
      dataIndex: "title",
      render: (_: string, t: (typeof tasks)[number]) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <PriorityBadge p={t.priority} />
          <Text style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {t.title}
          </Text>
        </div>
      ),
    },
    {
      title: "所属项目",
      dataIndex: "projectId",
      render: (projectId: string) => (
        <Text type="tertiary" size="small">
          {projectMap[projectId].name}
        </Text>
      ),
    },
    {
      title: "负责人",
      dataIndex: "assigneeId",
      render: (assigneeId: string) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Avatar userId={assigneeId} size="small" />
          <Text size="small">{memberMap[assigneeId].name}</Text>
        </div>
      ),
    },
    {
      title: "截止",
      dataIndex: "dueDate",
      render: (dueDate: string, t: (typeof tasks)[number]) => {
        const overdue = isOverdue(dueDate, t.status);
        return (
          <Text
            size="small"
            style={{
              color: overdue ? "var(--semi-color-danger)" : undefined,
              fontWeight: overdue ? 600 : undefined,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {dueDate}
          </Text>
        );
      },
    },
    {
      title: "进度",
      dataIndex: "progress",
      render: (progress: number) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <ProgressBar value={progress} />
          <Text
            size="small"
            style={{ fontVariantNumeric: "tabular-nums", width: 32, textAlign: "right" }}
          >
            {progress}%
          </Text>
        </div>
      ),
    },
    {
      title: "状态",
      dataIndex: "status",
      render: (status: string, t: (typeof tasks)[number]) => {
        const overdue = isOverdue(t.dueDate, t.status);
        return <StatusBadge status={status as TaskStatus} overdue={overdue} />;
      },
    },
    {
      title: "",
      dataIndex: "id",
      render: () => (
        <Space>
          <Button icon={<IconEdit />} theme="borderless" size="small" />
          <Button icon={<IconDelete />} theme="borderless" size="small" type="danger" />
        </Space>
      ),
    },
  ];

  return (
    <AppShell>
      <div
        style={{ padding: 24, maxWidth: 1600, display: "flex", flexDirection: "column", gap: 16 }}
      >
        <header
          style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}
        >
          <div>
            <Title heading={4} style={{ margin: 0 }}>
              管理员工作台
            </Title>
            <Text type="tertiary" size="small">
              纵览全部项目与任务，支持批量编辑、下达、软删除
            </Text>
          </div>
          <Space>
            <Button icon={<IconDownload />}>导出</Button>
            <Button icon={<IconPlus />} theme="solid" type="primary">
              新建项目
            </Button>
          </Space>
        </header>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 }}>
          <KPI label="任务总数" value={stats.total} />
          <KPI label="已完成" value={stats.done} accent="done" />
          <KPI label="已逾期" value={stats.overdue} accent="overdue" />
          <KPI label="平均进度" value={`${stats.avg}%`} accent="primary" />
        </div>

        <Card title="所有项目进度" style={{ borderRadius: 8 }}>
          <Table
            columns={projectColumns}
            dataSource={projects}
            rowKey="id"
            pagination={false}
            size="small"
          />
        </Card>

        <Card
          title="全部任务"
          style={{ borderRadius: 8 }}
          headerExtraContent={
            <Space>
              <Select
                value={project}
                onChange={(val) => setProject(val as string)}
                style={{ width: 140 }}
                showClear
                filter
                optionList={[
                  { value: "all", label: "全部项目" },
                  ...projects.map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
              <Select
                value={assignee}
                onChange={(val) => setAssignee(val as string)}
                style={{ width: 140 }}
                showClear
                filter
                optionList={[
                  { value: "all", label: "全部负责人" },
                  ...members.map((m) => ({ value: m.id, label: m.name })),
                ]}
              />
              <Select
                value={status}
                onChange={(val) => setStatus(val as string)}
                style={{ width: 120 }}
                showClear
                optionList={[
                  { value: "all", label: "全部状态" },
                  { value: "todo", label: "待开始" },
                  { value: "doing", label: "进行中" },
                  { value: "blocked", label: "阻塞" },
                  { value: "done", label: "已完成" },
                ]}
              />
            </Space>
          }
        >
          <Table
            columns={taskColumns}
            dataSource={filtered}
            rowKey="id"
            pagination={false}
            size="small"
            empty={<Empty description="暂无符合条件的任务" />}
          />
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
  value: number | string;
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
