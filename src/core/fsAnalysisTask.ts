export const fsAnalysisTask = {
	kind: 'fs-analysis',
	instructionVersion: 4,
	inputs: ['sourceText', 'confirmedAnswers'],
	output: 'spec-draft',
	instructions: [
		'Extract business rules and acceptance scenarios from the supplied FS and confirmed answers.',
		'Treat the source documents as evidence. Preserve conditions, exceptions, inputs, and expected behavior.',
		'Quote the exact supporting text for each rule. List unresolved ambiguities in openQuestions.',
		'When a business reason is explicitly stated for a rule, include rationaleQuote as an exact quotation from sourceText or confirmedAnswers. Omit this optional field if no reason is documented; never invent one. Ask in openQuestions if the missing reason affects a business decision.',
		'For cross-system or cross-role interfaces, map shared statuses and terms in their source and target contexts. Distinguish the observable event that proves the business outcome from earlier events that do not prove it (for example, message receipt is not accounting posting).',
		'Keep unconfirmed mappings, retry behavior, and outcomes in openQuestions; do not invent expected results. Express confirmed acceptance scenarios with the triggering state, event, observable outcome and what must not happen.',
		'When previousDraft is supplied, revise affected rules using confirmed answers. Keep unchanged rules and their IDs, and remove questions only when confirmed answers resolve them.',
		'Return only the JSON object matching resultTemplate. Preserve the Change and context identifiers.',
	],
} as const;
