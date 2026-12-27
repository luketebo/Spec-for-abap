export const ACCEPTANCE_TEMPLATE =
	'## Acceptance evidence\n\n- Acceptance result: pending\n- Evidence reference: \n';

export function hasAcceptedEvidence(content: string | undefined): boolean {
	const results = content?.match(/^- Acceptance result:[ \t]*.*$/gm);
	const references = content?.match(/^- Evidence reference:[ \t]*\S.*$/gm);
	return (
		results?.length === 1 &&
		results[0].trimEnd() === '- Acceptance result: passed' &&
		Boolean(references?.length)
	);
}
