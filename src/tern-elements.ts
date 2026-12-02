import { jsx, type JSX } from '@stencil-hq/tern/jsx-runtime';

export interface DocCommentWire {
  readonly id: string;
  readonly quote: string;
  readonly at?: number;
  readonly note: string;
}

export interface TernDocProps {
  readonly key?: string;
  readonly text: string;
  readonly edit?: boolean;
  readonly comment?: boolean;
  readonly comments?: readonly DocCommentWire[];
  readonly jump?: { readonly heading: number; readonly n: number };
  readonly label?: string;
  readonly onChange?: (event: { readonly raw: Readonly<Record<string, unknown>> }) => void;
}

export interface TernWebProps {
  readonly key?: string;
  readonly url: string;
  readonly title?: string;
  readonly w?: string | number;
  readonly h?: string | number;
}

/** Typed wrapper for Tern's native `<doc>` element (supported when `caps.kinds` includes `"doc"`). */
export function TernDoc(props: TernDocProps): JSX.Element {
  const { key, ...rest } = props;
  return jsx('doc', rest as Record<string, unknown>, key);
}

/** Typed wrapper for Tern's native `<web>` element (supported when `caps.kinds` includes `"web"`). */
export function TernWeb(props: TernWebProps): JSX.Element {
  const { key, ...rest } = props;
  return jsx('web', rest as Record<string, unknown>, key);
}
