import React from "react";
import { format, differenceInDays, addDays, startOfWeek } from "date-fns";
import { Typography } from "@douyinfe/semi-ui";

const { Text } = Typography;

export interface GanttTask {
  id: string;
  title: string;
  startDate: Date;
  endDate: Date;
  progress: number;
  status: string;
  assigneeName?: string;
}

interface GanttProps {
  tasks: GanttTask[];
}

function barColor(status: string): string {
  if (status === "done") return "var(--semi-color-success)";
  if (status === "doing") return "var(--semi-color-primary)";
  return "var(--semi-color-tertiary)";
}

export function GanttChart({ tasks }: GanttProps) {
  if (tasks.length === 0)
    return (
      <Text type="tertiary" style={{ display: "block", padding: 16, textAlign: "center" }}>
        无任务可显示
      </Text>
    );

  const minDate = new Date(Math.min(...tasks.map((t) => t.startDate.getTime())));
  const maxDate = new Date(Math.max(...tasks.map((t) => t.endDate.getTime())));

  const start = startOfWeek(minDate, { weekStartsOn: 1 });
  const end = addDays(maxDate, 7);
  const totalDays = differenceInDays(end, start);

  const dayWidth = 30;

  return (
    <div
      style={{
        overflowX: "auto",
        background: "var(--semi-color-bg-1)",
        border: "1px solid var(--semi-color-border)",
        borderRadius: 8,
      }}
    >
      <div style={{ minWidth: "max-content" }}>
        {/* Timeline Header */}
        <div
          style={{
            display: "flex",
            borderBottom: "1px solid var(--semi-color-border)",
            background: "var(--semi-color-fill-0)",
          }}
        >
          <div
            style={{
              width: 256,
              flexShrink: 0,
              borderRight: "1px solid var(--semi-color-border)",
              padding: "10px 12px",
              fontSize: 13,
              fontWeight: 500,
              color: "var(--semi-color-text-2)",
              display: "flex",
              alignItems: "center",
            }}
          >
            任务名称
          </div>
          <div style={{ display: "flex", width: totalDays * dayWidth }}>
            {Array.from({ length: totalDays }).map((_, i) => {
              const date = addDays(start, i);
              const isWeekend = date.getDay() === 0 || date.getDay() === 6;
              const isToday = format(date, "yyyy-MM-dd") === format(new Date(), "yyyy-MM-dd");

              return (
                <div
                  key={i}
                  style={{
                    width: dayWidth,
                    flexShrink: 0,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    borderRight: "1px solid var(--semi-color-border-light)",
                    height: 48,
                    fontSize: 10,
                    background: isWeekend
                      ? "var(--semi-color-fill-0)"
                      : isToday
                        ? "rgba(var(--semi-blue-0), 0.06)"
                        : undefined,
                    color: isToday ? "var(--semi-color-primary)" : "var(--semi-color-text-2)",
                    fontWeight: isToday ? 700 : undefined,
                  }}
                >
                  <span>{format(date, "EE")}</span>
                  <span>{format(date, "d")}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Tasks */}
        <div style={{ display: "flex", flexDirection: "column" }}>
          {tasks.map((task) => {
            const offsetDays = differenceInDays(task.startDate, start);
            const durationDays = differenceInDays(task.endDate, task.startDate) + 1;

            return (
              <div
                key={task.id}
                style={{
                  display: "flex",
                  borderBottom: "1px solid var(--semi-color-border-light)",
                  transition: "background 0.2s",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--semi-color-fill-0)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "";
                }}
              >
                <div
                  style={{
                    width: 256,
                    flexShrink: 0,
                    borderRight: "1px solid var(--semi-color-border)",
                    padding: "10px 12px",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                    background: "var(--semi-color-bg-1)",
                    zIndex: 10,
                  }}
                >
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 500,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    title={task.title}
                  >
                    {task.title}
                  </span>
                  <span
                    style={{
                      fontSize: 11,
                      color: "var(--semi-color-text-2)",
                      marginTop: 2,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {task.assigneeName || "未分配"}
                  </span>
                </div>
                <div
                  style={{
                    position: "relative",
                    display: "flex",
                    alignItems: "center",
                    padding: "8px 0",
                    width: totalDays * dayWidth,
                  }}
                >
                  {/* Grid lines */}
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      display: "flex",
                      pointerEvents: "none",
                    }}
                  >
                    {Array.from({ length: totalDays }).map((_, i) => {
                      const isWeekend =
                        addDays(start, i).getDay() === 0 || addDays(start, i).getDay() === 6;
                      return (
                        <div
                          key={i}
                          style={{
                            width: dayWidth,
                            height: "100%",
                            borderRight: "1px solid var(--semi-color-border-light)",
                            background: isWeekend ? "var(--semi-color-fill-0)" : undefined,
                            opacity: 0.3,
                          }}
                        />
                      );
                    })}
                  </div>

                  {/* Task Bar */}
                  <div
                    style={{
                      position: "absolute",
                      height: 32,
                      borderRadius: 4,
                      boxShadow: "var(--semi-shadow-elevated)",
                      cursor: "pointer",
                      overflow: "hidden",
                      display: "flex",
                      alignItems: "center",
                      left: offsetDays * dayWidth + 4,
                      width: durationDays * dayWidth - 8,
                      backgroundColor: barColor(task.status),
                    }}
                  >
                    <div
                      style={{
                        position: "absolute",
                        top: 0,
                        bottom: 0,
                        left: 0,
                        background: "rgba(0,0,0,0.1)",
                        width: `${task.progress}%`,
                      }}
                    />
                    <span
                      style={{
                        position: "relative",
                        zIndex: 1,
                        padding: "0 6px",
                        fontSize: 10,
                        color: "#fff",
                        fontWeight: 500,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {task.progress}%
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
