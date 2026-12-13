import { AVATAR_TONES, type AvatarColor } from "@tietie/shared";

import { defaultNicknames } from "../store/identity-store";

const expressions = [
  <path d="M11 13v2m10-2v2M12 19q4 6 8 0" />,
  <>
    <path d="M8.5 14q2.5-5 5 0m5 0q2.5-5 5 0" />
    <path d="M12.5 18.5h7q-3.5 8-7 0Z" fill="currentColor" />
  </>,
  <path d="M10.5 12.5V15m9-2.5 3 1.5-3 1.5m-7 4q4 5 8-1" />,
  <>
    <circle cx="10.5" cy="14" r="3.3" />
    <circle cx="21.5" cy="14" r="3.3" />
    <path d="M14 14h4m-5 6q3 3.5 6 0" />
  </>,
  <path d="M8.5 12l4 2-4 2m15-4-4 2 4 2m-11 3q4 5 7 0" />,
  <path d="M8 14q2.5 3 5 0m6 0q2.5 3 5 0m-11.5 5q1.5 4 3.5 1 2 3 3.5-1" />,
];

export function NoteAvatar({
  nickname,
  color,
  variant = "member",
}: {
  nickname: string;
  color: AvatarColor;
  variant?: "member" | "comment" | "signature";
}) {
  // eslint-disable-next-line security/detect-object-injection -- only normalized avatar colors reach the renderer.
  const tone = AVATAR_TONES[color];
  const decorative = variant !== "member";
  const preset = defaultNicknames.indexOf(nickname);
  const face =
    preset >= 0
      ? preset % expressions.length
      : Array.from(nickname).reduce(
          (hash, char) => (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0,
          0,
        ) % expressions.length;
  return (
    <span
      className={`note-avatar ${variant}-avatar ${tone.className}`}
      role={decorative ? undefined : "img"}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : nickname}
      data-tip={nickname}
    >
      <svg
        viewBox="0 0 32 32"
        aria-hidden="true"
        stroke="currentColor"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
      >
        <path
          className="avatar-paper"
          d="M6 2.5H26Q29.5 2.5 29.5 6V26Q29.5 29.5 26 29.5H9.5L2.5 22.5V6Q2.5 2.5 6 2.5Z"
        />
        <path
          d="M3 22.5H7Q10 22.5 10 25.5V29Z"
          fill="#fff9e9"
          strokeWidth="1.35"
        />
        <path d="M6.5 6.5h7" opacity=".65" stroke="white" />
        <path
          d="M7.5 18h1m15 0h1"
          stroke="var(--peer-color)"
          strokeWidth="2.4"
        />
        <g strokeWidth="2.1">{expressions.at(face)}</g>
      </svg>
    </span>
  );
}
