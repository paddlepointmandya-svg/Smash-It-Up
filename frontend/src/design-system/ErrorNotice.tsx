import { friendlyError } from "../lib/errors";
import { Notice } from "./Surface";

export function ErrorNotice({ error }: { error: unknown }) {
  if (!error) return null;
  const f = friendlyError(error);
  return (
    <Notice tone="danger" title={f.title}>
      {f.message}
    </Notice>
  );
}
