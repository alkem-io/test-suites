/**
 * PHOENIX GAP stand-ins: legacy lib calls this area's walks still name, which the
 * Phoenix-native lib does not provide (and Phoenix does not serve yet — see the
 * skip reason at the top of each spec). They keep the walks compiling and fail
 * loudly if a skipped walk is ever un-skipped without being ported. Replace each
 * with the Phoenix-native call once the capability exists.
 */
 
export type LegacyAny = any;

export const phoenixGap =
  (name: string, why: string) =>
  (..._args: any[]): any => {
    throw new Error(`PHOENIX GAP: ${name} — ${why}`);
  };
