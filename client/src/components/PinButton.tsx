import "./PinButton.css";

export function PinButton({ label, pinned, onToggle, className = "" }: {
  label: string;
  pinned: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`pin-button${className ? ` ${className}` : ""}`}
      aria-pressed={pinned}
      aria-label={`${pinned ? "Unpin" : "Pin"} ${label}`}
      title={pinned ? "Unpin window" : "Pin window to the screen"}
      onClick={onToggle}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 3h6l-1 6 3 3v2h-4v6l-1 1-1-1v-6H7v-2l3-3Z" />
      </svg>
    </button>
  );
}
