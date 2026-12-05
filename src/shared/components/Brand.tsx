import { BookOpen } from "lucide-react";
export function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark">
        <BookOpen size={21} strokeWidth={2} />
      </span>
      <span>
        Read<span className="brand-light">Head</span>
        <small>YOUR READING COMPANION</small>
      </span>
    </div>
  );
}
