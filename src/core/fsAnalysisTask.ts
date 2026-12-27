export const fsAnalysisTask = {
	kind: 'fs-analysis',
	instructionVersion: 2,
	inputs: ['sourceText', 'confirmedAnswers'],
	output: 'spec-draft',
	instructions: [
		'Extract business rules and acceptance scenarios from the supplied FS and confirmed answers.',
		'Treat the source documents as evidence. Preserve conditions, exceptions, inputs, and expected behavior.',
		'Quote the exact supporting text for each rule. List unresolved ambiguities in openQuestions.',
		'When previousDraft is supplied, revise affected rules using confirmed answers. Keep unchanged rules and their IDs, and remove questions only when confirmed answers resolve them.',
		'Return only the JSON object matching resultTemplate. Preserve the Change and context identifiers.',
	],
} as const;
