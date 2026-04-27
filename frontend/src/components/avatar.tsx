import { Avatar as SemiAvatar } from "@douyinfe/semi-ui";
import { memberMap } from "@/lib/mock";

export function Avatar({
  userId,
  size = "small",
}: {
  userId: string;
  size?: "small" | "default" | "large";
}) {
  const m = memberMap[userId];
  if (!m) return null;
  return (
    <SemiAvatar size={size} color="blue">
      {m.avatar}
    </SemiAvatar>
  );
}
