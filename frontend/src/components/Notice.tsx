import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Collapse, type AlertProps } from "@mui/material";

/** How long each kind stays up, in ms. Errors stay longer so they can be read. */
export const NOTICE_DURATION: Record<NonNullable<AlertProps["severity"]>, number> = {
  success: 4000,
  info: 5000,
  warning: 7000,
  error: 8000,
};

type Props = Omit<AlertProps, "onClose" | "children"> & {
  /** Shown while truthy. A new value shows it again after it was hidden. */
  show: unknown;
  children?: ReactNode;
  /** Called when it hides (timer or close button). */
  onClose?: () => void;
  /** Override the per-severity duration; 0 keeps it up until closed. */
  duration?: number;
};

/**
 * A message that hides itself after a few seconds and has a close button.
 * Hovering pauses the timer so it can be read.
 */
export default function Notice({ show, children, onClose, duration, severity = "success", ...alert }: Props) {
  const [hiddenFor, setHiddenFor] = useState<unknown>(undefined);
  const [hover, setHover] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const visible = !!show && hiddenFor !== show;
  const ms = duration ?? NOTICE_DURATION[severity];

  const hide = () => {
    setHiddenFor(show);
    closeRef.current?.();
  };

  useEffect(() => {
    if (!visible || hover || ms <= 0) return;
    const t = setTimeout(hide, ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, hover, ms, show]);

  // Show again when a new message arrives
  useEffect(() => {
    if (show && hiddenFor !== undefined && hiddenFor !== show) setHiddenFor(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show]);

  return (
    <Collapse in={visible} unmountOnExit>
      <Alert
        severity={severity}
        onClose={hide}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        role={severity === "error" ? "alert" : "status"}
        {...alert}
      >
        {children ?? (typeof show === "string" ? show : null)}
      </Alert>
    </Collapse>
  );
}
