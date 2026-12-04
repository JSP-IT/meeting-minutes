/** Product mark: a minutes sheet with a check mark. Decorative; the product name is always shown next to it. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect x="2" y="2" width="28" height="28" rx="8" className="logo__bg" />
      <rect x="9" y="8" width="14" height="2.4" rx="1.2" className="logo__line" />
      <rect x="9" y="13" width="10" height="2.4" rx="1.2" className="logo__line" />
      <path d="M10 21.2l3.2 3.2 7-7" className="logo__check" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
