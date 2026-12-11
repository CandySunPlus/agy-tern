export const YOLO_UNAVAILABLE =
  'YOLO is unavailable with sandboxing: official agy permission bypass can disable terminal sandboxing. Use --mode auto when agy offers sandboxed Auto mode.';

export function isPermissionBypassMode(value: string): boolean {
  const normalized = value.toLowerCase().replace(/[^a-z]/g, '');
  return /yolo|bypass|skippermissions|dangerously|dontask|turbo/.test(normalized);
}
