export function StarArkLogo({ size = 20, className = '' }: { size?: number; className?: string }) {
  return (
    <img
      src="/icon-256.png"
      alt="StarArk"
      width={size}
      height={size}
      draggable={false}
      style={{ width: size, height: size }}
      className={`shrink-0 rounded-[22%] object-cover select-none ${className}`}
    />
  )
}
