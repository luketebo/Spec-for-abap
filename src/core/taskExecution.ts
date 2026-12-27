export type TaskExecution =
	| { status: 'completed'; result: unknown }
	| { status: 'deferred' }
	| { status: 'cancelled' };

export type TaskExecutor<Task> = (task: Task) => Promise<TaskExecution>;
