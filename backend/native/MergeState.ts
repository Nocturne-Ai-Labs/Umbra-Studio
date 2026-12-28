export const enum MergeEvent { Start, Cancel, Shutdown, CancelMarked, ShutdownMarked }
export const enum MergeAction { Ignore, Admit, WaitOpen, Mark, Drain, Arm, Kill }

export type MergeStateRules = {
  mergeState(event: MergeEvent, opening: number, owned: number, settling: number, armed: number): MergeAction;
};
