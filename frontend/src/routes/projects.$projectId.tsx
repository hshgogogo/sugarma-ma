import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { isOverdue } from "@/lib/mock";
import { ProgressBar, StatusBadge, PriorityBadge } from "@/components/status";
import { Avatar } from "@/components/avatar";
import { GanttChart } from "@/components/gantt";
import type { GanttTask } from "@/components/gantt";
import { useCurrentUser } from "@/lib/role-context";
import { fetchProject } from "@/lib/api";
import { Card, Button, Select, Table, Typography, Empty, Tag, Space, Spin } from "@douyinfe/semi-ui";
import { IconArrowLeft, IconLock, IconPlus, IconEdit, IconDelete } from "@douyinfe/semi-icons";
import { useMemo, useState, useEffect } from "react";
import type { TaskStatus, Task, Project, Member, OKR } from "@/lib/types";

const { Title, Text } = Typography;

interface ProjectDetailData {
  project: Project;
  owner: Member;
  avgProgress: number;
  tasks: Task[];
  okrs: OKR[];
}

export const Route = createFileRoute("/projects/$projectId")({
  component: ProjectDetail,
  notFoundComponent: () => (
    <AppShell>
      <div style={{ padding: 48, textAlign: "center" }}>
        <Empty description="未找到该项目" />
      </div>
    </AppShell>
  ),
});

function ProjectDetail() {
  const { projectId } = Route.useParams();
  const { currentUserId, role, members } = useCurrentUser();
  const [data, setData] = useState<ProjectDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchProject(projectId)
      .then((d) => setData({ project: d, owner: d.owner, avgProgress: d.avgProgress, tasks: d.tasks, okrs: d.okrs }))
      .catch((err) => {
        if (err.message.includes("404")) throw notFound();
        setError(err.message);
      });
  }, [projectId]);

  if (error) {
    return (
      <AppShell>
        <div style={{ padding: 24 }}>
          <Empty description={`加载失败: ${error}`} />
        </div>
      </AppShell>
    );
  }

  if (!data) {
    return (
      <AppShell>
        <div style={{ padding: 48, textAlign: "center" }}>
          <Spin size="large" />
        </div>
      </AppShell>
    );
  }

  const { project, owner, avgProgress, tasks: pTasks, okrs: projectOkrs } = data;
  const canEdit = role === "Admin" || project.ownerId === currentUserId;

  const memberMap = useMemo(() => Object.fromEntries(members.map((m) => [m.id, m])), [members]);

  return <ProjectDetailInner project={project} owner={owner} avgProgress={avgProgress} pTasks={pTasks} projectOkrs={projectOkrs} canEdit={canEdit} members={members} memberMap={memberMap} />;
}

function ProjectDetailInner({ project, owner, avgProgress, pTasks, projectOkrs, canEdit, members, memberMap }: {
  project: Project;
  owner: Member;
  avgProgress: number;
  pTasks: Task[];
  projectOkrs: OKR[];
  canEdit: boolean;
  members: Member[];
  memberMap: Record<string, Member>;
}) {
  const ganttTasks = useMemo<GanttTask[]>(
    () =>
      pTasks.map((t) => {
        const due = new Date(t.dueDate);
        const start = new Date(due);
        start.setDate(start.getDate() - Math.max(7, Math.round((100 - t.progress) * 0.2)));
        return {
          id: t.id,
          title: t.title,
          startDate: start,
          endDate: due,
          progress: t.progress,
          status: t.status,
          assigneeName: memberMap[t.assigneeId]?.name,
        };
      }),
    [pTasks, memberMap],
  );

  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [filterAssignee, setFilterAssignee] = useState<string>("all");

  const filtered = pTasks.filter((t) => {
    if (filterStatus !== "all" && t.status !== filterStatus) return false;
    if (filterAssignee !== "all" && t.assigneeId !== filterAssignee) return false;
    return true;
  });

  const taskColumns = [
    {
      title: "任务",
      dataIndex: "title",
      render: (_: string, t: Task) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <PriorityBadge p={t.priority} />
          <Text style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {t.title}
          </Text>
        </div>
      ),
    },
    {
      title: "负责人",
      dataIndex: "assigneeId",
      render: (assigneeId: string) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Avatar userId={assigneeId} size="small" />
          <Text size="small">{memberMap[assigneeId]?.name ?? "未知"}</Text>
        </div>
      ),
    },
    {
      title: "截止",
      dataIndex: "dueDate",
      render: (dueDate: string, t: Task) => {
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
      render: (status: string, t: Task) => {
        const overdue = isOverdue(t.dueDate, t.status);
        return <StatusBadge status={status as TaskStatus} overdue={overdue} />;
      },
    },
    ...(canEdit
      ? [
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
      ]
      : []),
  ];

  return (
    <AppShell>
      <div
        style={{ padding: 24, maxWidth: 1500, display: "flex", flexDirection: "column", gap: 20 }}
      >
        <Link
          to="/projects"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            fontSize: 12,
            color: "var(--semi-color-text-2)",
          }}
        >
          <IconArrowLeft size="small" /> 返回项目列表
        </Link>

        <Card style={{ borderRadius: 8 }} bodyStyle={{ padding: 20 }}>
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: 16,
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <Text type="tertiary" size="small" style={{ fontFamily: "monospace" }}>
                {project.code}
              </Text>
              <Title heading={3} style={{ margin: "4px 0 0" }}>
                {project.name}
              </Title>
              <Text type="tertiary" size="small" style={{ marginTop: 6, display: "block" }}>
                {project.description}
              </Text>
              <div
                style={{
                  marginTop: 12,
                  display: "flex",
                  alignItems: "center",
                  gap: 16,
                  fontSize: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <Avatar userId={owner.id} size="small" />{" "}
                  <Text type="tertiary" size="small">
                    负责人 {owner.name}
                  </Text>
                </div>
                <Text type="tertiary" size="small">
                  周期 {project.startDate} → {project.endDate}
                </Text>
                <Text type="tertiary" size="small">
                  状态{" "}
                  {project.status === "active"
                    ? "进行中"
                    : project.status === "paused"
                      ? "已暂停"
                      : "已归档"}
                </Text>
              </div>
            </div>
            <div style={{ textAlign: "right", flexShrink: 0 }}>
              <Text type="tertiary" size="small">
                项目进度
              </Text>
              <div
                style={{
                  fontSize: 28,
                  fontWeight: 600,
                  color: "var(--semi-color-primary)",
                  fontVariantNumeric: "tabular-nums",
                  letterSpacing: "-0.02em",
                }}
              >
                {avgProgress}%
              </div>
              <div style={{ width: 128, marginTop: 4 }}>
                <ProgressBar value={avgProgress} />
              </div>
            </div>
          </div>
          {!canEdit && (
            <div
              style={{
                marginTop: 12,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11,
                color: "var(--semi-color-text-2)",
                background: "var(--semi-color-fill-0)",
                padding: "4px 8px",
                borderRadius: 4,
              }}
            >
              <IconLock size="small" /> 你无权编辑该项目的基础信息
            </div>
          )}
        </Card>

        <Card
          title="本季度 OKR"
          style={{ borderRadius: 8 }}
          headerExtraContent={
            <Text
              type="tertiary"
              size="small"
              style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              <IconLock size="small" /> OKR 仅可由 OKR 负责人在多维表格中维护
            </Text>
          }
        >
          {projectOkrs.length === 0 && (
            <Text type="tertiary" size="small">
              暂无 OKR
            </Text>
          )}
          {projectOkrs.map((o) => (
            <div key={o.id} style={{ marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Tag color="grey" size="small">
                  {o.quarter}
                </Tag>
                <Text style={{ fontWeight: 500 }}>O：{o.objective}</Text>
              </div>
              <ul
                style={{
                  marginTop: 8,
                  marginLeft: 16,
                  listStyle: "none",
                  padding: 0,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                {o.keyResults.map((kr) => (
                  <li
                    key={kr.id}
                    style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 14 }}
                  >
                    <Text type="tertiary" size="small" style={{ width: 24 }}>
                      KR
                    </Text>
                    <Text
                      style={{
                        flex: 1,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {kr.text}
                    </Text>
                    <div style={{ width: 128 }}>
                      <ProgressBar value={kr.progress} />
                    </div>
                    <Text
                      type="tertiary"
                      size="small"
                      style={{ fontVariantNumeric: "tabular-nums", width: 36, textAlign: "right" }}
                    >
                      {kr.progress}%
                    </Text>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Card>

        <Card
          title="任务列表"
          style={{ borderRadius: 8 }}
          headerExtraContent={
            <Space>
              <Select
                value={filterStatus}
                onChange={(val) => setFilterStatus(val as string)}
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
              <Select
                value={filterAssignee}
                onChange={(val) => setFilterAssignee(val as string)}
                style={{ width: 140 }}
                showClear
                filter
                optionList={[
                  { value: "all", label: "全部负责人" },
                  ...members.map((m) => ({ value: m.id, label: m.name })),
                ]}
              />
              {canEdit && (
                <Button icon={<IconPlus />} theme="solid" type="primary" size="small">
                  下达任务
                </Button>
              )}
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

        <Card title="甘特图" style={{ borderRadius: 8 }}>
          <GanttChart tasks={ganttTasks} />
        </Card>
      </div>
    </AppShell>
  );
}
