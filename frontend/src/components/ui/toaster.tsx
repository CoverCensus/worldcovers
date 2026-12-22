import { useToast } from "@/hooks/use-toast";
import { Toast, ToastClose, ToastDescription, ToastProvider, ToastTitle, ToastViewport } from "@/components/ui/toast";

export function Toaster() {
  const { toasts } = useToast();

  return (
    <ToastProvider>
      {toasts.map(function ({ id, title, description, action, duration, ...props }) {
        // An error stays until it is dismissed (Trello T136): five seconds is
        // not long enough to read one, let alone act on it. Other messages
        // keep the library's timing unless the caller set one.
        const shownFor = duration ?? (props.variant === "destructive" ? Infinity : undefined);
        return (
          <Toast key={id} duration={shownFor} {...props}>
            <div className="grid gap-1">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && <ToastDescription>{description}</ToastDescription>}
            </div>
            {action}
            <ToastClose />
          </Toast>
        );
      })}
      <ToastViewport />
    </ToastProvider>
  );
}
