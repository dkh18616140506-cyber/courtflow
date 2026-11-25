import { avatarColor } from './helpers.js';

export default function Avatar({ name, size = 36, className = '' }) {
  const label = String(name || '球友');
  return (
    <svg className={`avatar ${className}`} width={size} height={size} viewBox="0 0 40 40" role="img" aria-label={`${label}的头像`}>
      <rect width="40" height="40" rx="14" fill={avatarColor(label)} />
      <text x="20" y="25" textAnchor="middle" fontSize="17" fontWeight="700" fill="#29413f">{label.slice(0, 1)}</text>
    </svg>
  );
}
