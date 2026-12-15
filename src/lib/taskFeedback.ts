export const TASK_FEEDBACK_LEVELS = ['essential', 'detailed', 'technical'] as const
export type TaskFeedbackDetail = (typeof TASK_FEEDBACK_LEVELS)[number]
export const DEFAULT_TASK_FEEDBACK_DETAIL: TaskFeedbackDetail = 'detailed'

export const TASK_FEEDBACK_LABELS: Record<TaskFeedbackDetail, string> = {
  essential: 'Essential',
  detailed: 'Detailed',
  technical: 'Technical',
}
