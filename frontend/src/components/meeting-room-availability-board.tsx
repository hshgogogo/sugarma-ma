import { Button, Empty, Input, Spin, Tag, Tooltip, Typography } from "@douyinfe/semi-ui";
import { IconRefresh, IconSearch } from "@douyinfe/semi-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchMeetingRoomSchedule } from "@/lib/api";
import type { FetchMeetingRoomScheduleParams } from "@/lib/api";
import type {
  MeetingRoomAvailabilityBoard as MeetingRoomAvailabilityBoardData,
  MeetingRoomAvailabilityRoom,
  MeetingRoomAvailabilitySlot,
  MeetingRoomAvailabilitySlotStatus,
} from "@/lib/types";

const { Text } = Typography;
const ROOM_COLUMN_WIDTH = 132;
const SLOT_COLUMN_WIDTH = 44;

type BoardLoader = (
  params: FetchMeetingRoomScheduleParams,
) => Promise<MeetingRoomAvailabilityBoardData>;

export interface MeetingRoomAvailabilityBoardProps {
  date: string;
  selectedStartAt?: string;
  selectedEndAt?: string;
  selectedRoomId?: string;
  title?: string;
  className?: string;
  loadBoard?: BoardLoader;
  onRoomSelect?: (room: MeetingRoomAvailabilityRoom) => void;
}

type DateTimeParts = {
  date: string;
  minutes: number;
};

const statusMeta: Record<MeetingRoomAvailabilitySlotStatus, { label: string; className: string }> =
  {
    available: { label: "可用", className: "is-available" },
    occupied: { label: "已占用", className: "is-occupied" },
    unknown: { label: "未知", className: "is-unknown" },
  };

function isScheduleDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function parseDateTimeParts(value?: string): DateTimeParts | null {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})[T\s](\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hour = Number(match[2]);
  const minute = Number(match[3]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return { date: match[1], minutes: hour * 60 + minute };
}

function formatClock(value: string): string {
  const parts = parseDateTimeParts(value);
  if (!parts) return value;
  const hour = Math.floor(parts.minutes / 60);
  const minute = parts.minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function formatCacheTime(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return "";
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

function selectionWindow(
  date: string,
  selectedStartAt?: string,
  selectedEndAt?: string,
): { start: number; end: number } | null {
  const start = parseDateTimeParts(selectedStartAt);
  const end = parseDateTimeParts(selectedEndAt);
  if (!start || !end) return null;

  const startMinute =
    start.date < date ? 0 : start.date > date ? 24 * 60 : Math.max(0, start.minutes);
  const endMinute =
    end.date > date ? 24 * 60 : end.date < date ? 0 : Math.min(24 * 60, end.minutes);

  if (endMinute <= startMinute) return null;
  return { start: startMinute, end: endMinute };
}

function isSlotSelected(
  slot: MeetingRoomAvailabilitySlot,
  date: string,
  selection: { start: number; end: number } | null,
): boolean {
  if (!selection) return false;
  const start = parseDateTimeParts(slot.start);
  const end = parseDateTimeParts(slot.end);
  if (!start || !end || start.date !== date) return false;
  return start.minutes < selection.end && selection.start < end.minutes;
}

function firstSlots(board?: MeetingRoomAvailabilityBoardData): MeetingRoomAvailabilitySlot[] {
  return board?.rooms.find((room) => room.slots.length > 0)?.slots ?? [];
}

function classNames(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

function slotTooltip(room: MeetingRoomAvailabilityRoom, slot: MeetingRoomAvailabilitySlot): string {
  const status = statusMeta[slot.status].label;
  const detail = slot.canSeeDetail && slot.title ? ` · ${slot.title}` : "";
  return `${room.roomName} ${formatClock(slot.start)}-${formatClock(slot.end)} · ${status}${detail}`;
}

export function MeetingRoomAvailabilityBoard({
  date,
  selectedStartAt,
  selectedEndAt,
  selectedRoomId,
  title = "会议室忙闲看板",
  className,
  loadBoard = fetchMeetingRoomSchedule,
  onRoomSelect,
}: MeetingRoomAvailabilityBoardProps) {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [board, setBoard] = useState<MeetingRoomAvailabilityBoardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestVersion, setRequestVersion] = useState(0);
  const forceNextRequest = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!isScheduleDate(date)) {
      setBoard(null);
      setError("请选择有效会议日期");
      setLoading(false);
      return;
    }

    let cancelled = false;
    const forceRefresh = forceNextRequest.current;
    forceNextRequest.current = false;
    setLoading(true);
    setError(null);

    loadBoard({
      date,
      query: debouncedQuery || undefined,
      forceRefresh,
    })
      .then((nextBoard) => {
        if (cancelled) return;
        setBoard(nextBoard);
      })
      .catch((err) => {
        if (cancelled) return;
        setBoard(null);
        setError(err instanceof Error ? err.message : "会议室忙闲查询失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [date, debouncedQuery, loadBoard, requestVersion]);

  const slots = useMemo(() => firstSlots(board ?? undefined), [board]);
  const selection = useMemo(
    () => selectionWindow(date, selectedStartAt, selectedEndAt),
    [date, selectedEndAt, selectedStartAt],
  );
  const gridTemplateColumns = `${ROOM_COLUMN_WIDTH}px repeat(${slots.length}, ${SLOT_COLUMN_WIDTH}px)`;
  const cacheTime = formatCacheTime(board?.cacheExpiresAt);
  const hasRooms = Boolean(board?.rooms.length);
  const hasSlots = slots.length > 0;

  const handleRefresh = () => {
    forceNextRequest.current = true;
    setRequestVersion((value) => value + 1);
  };

  return (
    <section
      className={classNames("meeting-room-availability-board", className)}
      aria-busy={loading}
    >
      <div className="meeting-room-availability-toolbar">
        <div className="meeting-room-availability-title">
          <Text strong>{title}</Text>
          <Text type="tertiary" size="small">
            {date}
            {board ? ` · ${formatClock(board.rangeStart)}-${formatClock(board.rangeEnd)}` : ""}
          </Text>
        </div>
        <div className="meeting-room-availability-actions">
          <Input
            value={query}
            onChange={setQuery}
            prefix={<IconSearch />}
            showClear
            size="small"
            placeholder="搜索会议室"
            aria-label="搜索会议室"
          />
          <Button
            icon={<IconRefresh />}
            size="small"
            theme="light"
            loading={loading}
            onClick={handleRefresh}
            disabled={!isScheduleDate(date)}
            title="刷新会议室忙闲"
          >
            刷新
          </Button>
        </div>
      </div>

      <div className="meeting-room-availability-meta">
        {board ? (
          <>
            <Tag size="small" color={board.cached ? "blue" : "green"}>
              {board.cached ? "缓存数据" : "实时数据"}
            </Tag>
            {cacheTime ? (
              <Text type="tertiary" size="small">
                缓存至 {cacheTime}
              </Text>
            ) : null}
          </>
        ) : (
          <Tag size="small" color="grey">
            未加载
          </Tag>
        )}
        <div className="meeting-room-availability-legend" aria-label="忙闲状态图例">
          {Object.entries(statusMeta).map(([status, meta]) => (
            <span key={status} className="meeting-room-availability-legend-item">
              <span
                className={classNames("meeting-room-availability-legend-dot", meta.className)}
              />
              {meta.label}
            </span>
          ))}
          <span className="meeting-room-availability-legend-item">
            <span className="meeting-room-availability-legend-dot is-selected" />
            当前时间段
          </span>
        </div>
      </div>

      {error ? (
        <div className="meeting-room-availability-alert" role="alert">
          <Text type="danger" size="small">
            会议室忙闲加载失败：{error}
          </Text>
          <Text type="tertiary" size="small">
            可继续编辑任务，保存时仍会实时校验会议室。
          </Text>
        </div>
      ) : null}

      {loading && !board ? (
        <div className="meeting-room-availability-loading">
          <Spin size="middle" />
          <Text type="tertiary" size="small">
            正在查询会议室忙闲
          </Text>
        </div>
      ) : null}

      {board && hasRooms && hasSlots ? (
        <div className="meeting-room-availability-grid-wrap">
          <div
            className="meeting-room-availability-grid"
            style={{ minWidth: ROOM_COLUMN_WIDTH + slots.length * SLOT_COLUMN_WIDTH }}
          >
            <div
              className="meeting-room-availability-row meeting-room-availability-grid-header"
              style={{ gridTemplateColumns }}
            >
              <div className="meeting-room-availability-room meeting-room-availability-room-header">
                会议室
              </div>
              {slots.map((slot) => (
                <div key={slot.start} className="meeting-room-availability-time">
                  {formatClock(slot.start)}
                </div>
              ))}
            </div>

            {board.rooms.map((room) => {
              const selectedRoom = room.roomId === selectedRoomId;
              return (
                <div
                  key={room.roomId}
                  className={classNames(
                    "meeting-room-availability-row",
                    selectedRoom && "is-selected-room",
                  )}
                  style={{ gridTemplateColumns }}
                >
                  <div className="meeting-room-availability-room" title={room.roomName}>
                    <Text
                      strong={selectedRoom}
                      ellipsis={{ showTooltip: true }}
                      className="meeting-room-availability-room-name"
                    >
                      {room.roomName}
                    </Text>
                    {room.capacity ? (
                      <Text type="tertiary" size="small">
                        {room.capacity}人
                      </Text>
                    ) : null}
                  </div>
                  {room.slots.map((slot) => {
                    const meta = statusMeta[slot.status];
                    const selectedSlot = isSlotSelected(slot, date, selection);
                    const slotClassName = classNames(
                      "meeting-room-availability-slot",
                      meta.className,
                      selectedSlot && "is-selected",
                      selectedRoom && "is-selected-room-slot",
                    );
                    const content = (
                      <span className="meeting-room-availability-slot-label">{meta.label}</span>
                    );

                    return (
                      <Tooltip key={slot.start} content={slotTooltip(room, slot)}>
                        {onRoomSelect ? (
                          <button
                            type="button"
                            className={slotClassName}
                            disabled={slot.status !== "available"}
                            onClick={() => onRoomSelect(room)}
                            aria-label={slotTooltip(room, slot)}
                          >
                            {content}
                          </button>
                        ) : (
                          <div className={slotClassName} aria-label={slotTooltip(room, slot)}>
                            {content}
                          </div>
                        )}
                      </Tooltip>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {board && !hasRooms ? (
        <div className="meeting-room-availability-empty">
          <div className="meeting-room-availability-empty-content">
            <Empty description={query.trim() ? "未找到匹配会议室" : "未找到会议室"} />
            <Text type="tertiary" size="small">
              {query.trim() ? "调整搜索条件或清空搜索后重试。" : "请刷新或稍后再试。"}
            </Text>
          </div>
        </div>
      ) : null}

      {board && hasRooms && !hasSlots ? (
        <div className="meeting-room-availability-empty">
          <div className="meeting-room-availability-empty-content">
            <Empty description="未找到会议室忙闲数据" />
            <Text type="tertiary" size="small">
              飞书接口暂时不可用，刷新后仍失败时请稍后再试。
            </Text>
          </div>
        </div>
      ) : null}
    </section>
  );
}
