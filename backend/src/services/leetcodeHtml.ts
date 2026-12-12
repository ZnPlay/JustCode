import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';

// Use the parser's node types so text and HTML elements can be handled separately.
type HtmlNode = DefaultTreeAdapterMap['node'];
type HtmlElement = DefaultTreeAdapterMap['element'];
// Keep each section label with its HTML node so the importer can locate the original text.
type Marker = { kind: 'example' | 'constraints' | 'input' | 'output' | 'explanation'; node: HtmlElement; number?: number };

// Check for a tag before reading element attributes or applying formatting rules.
function isElement(node: HtmlNode): node is HtmlElement {
    return 'tagName' in node;
}

// Treat text and other nodes without children as the end of a branch.
function children(node: HtmlNode): HtmlNode[] {
    return 'childNodes' in node ? node.childNodes : [];
}

// Join text across nested tags so a label split by formatting still matches.
function textContent(node: HtmlNode): string {
    return 'value' in node ? node.value : children(node).map(textContent).join('');
}

// Look for labels in headings and bold text without searching inside code, scripts, styles or templates.
// Text inside a code element can still be part of a surrounding heading or bold label.
function markers(node: HtmlNode, result: Marker[] = []): Marker[] {
    if (isElement(node)) {
        if (['script', 'style', 'template', 'code'].includes(node.tagName)) return result;
        if (['strong', 'b', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(node.tagName)) {
            const text = textContent(node).trim();
            const example = /^Example\s+(\d+)\s*:\s*$/i.exec(text);
            const field = /^(Constraints|Input|Output|Explanation)\s*:\s*$/i.exec(text);
            if (example || field) {
                result.push({
                    kind: example ? 'example' : field![1].toLowerCase() as Marker['kind'],
                    node,
                    ...(example ? { number: Number(example[1]) } : {}),
                });
                return result;
            }
        }
    }
    for (const child of children(node)) markers(child, result);
    return result;
}

// Stop the preceding section just before the label's opening tag.
function start(marker: Marker): number { return marker.node.sourceCodeLocation!.startOffset; }
// Read the next value from the first character after the label.
function end(marker: Marker): number { return marker.node.sourceCodeLocation!.endOffset; }

// Resolve relative links against the problem page and allow only HTTP or HTTPS links without credentials.
function safeUrl(value: string | undefined, sourceUrl: string): string | null {
    if (!value?.trim()) return null;
    try {
        const url = new URL(value, sourceUrl);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
        return url.href.replace(/[<>]/g, char => encodeURIComponent(char));
    } catch {
        return null;
    }
}

// Escape brackets and backslashes so a label cannot close its Markdown link early.
function escapeLabel(value: string): string {
    return value.replace(/([\\\[\]])/g, '\\$1').replace(/\s+/g, ' ');
}

// Keep a multi-part exponent or subscript together by wrapping it in parentheses.
function mathSuffix(value: string, symbol: string): string {
    const text = value.trim();
    return `${symbol}${/^[a-z0-9]+$/i.test(text) ? text : `(${text})`}`;
}

// Let the HTML parser decode special characters once so escaped text keeps its meaning.
// Use Markdown for descriptions and skip emphasis and code formatting for test values.
export function htmlToText(html: string, sourceUrl: string, markdown = false): string {
    // Convert each element to text while preserving math, links and images.
    function render(node: HtmlNode): string {
        if ('value' in node) return node.value;
        if (!isElement(node)) return children(node).map(render).join('');
        if (['script', 'style', 'template'].includes(node.tagName)) return '';
        const content = children(node).map(render).join('');
        // Read attributes from the current element so image and link URLs use the right source.
        const attr = (name: string) => node.attrs.find(item => item.name === name)?.value;
        switch (node.tagName) {
            case 'sup': return mathSuffix(content, '^');
            case 'sub': return mathSuffix(content, '_');
            case 'br': return '\n';
            case 'img': {
                const alt = attr('alt') || 'Image';
                const url = safeUrl(attr('src'), sourceUrl);
                return url ? `![${escapeLabel(alt)}](<${url}>)` : `[Image unavailable: ${escapeLabel(alt)}]`;
            }
            case 'a': {
                const url = safeUrl(attr('href'), sourceUrl);
                return url ? `[${escapeLabel(content || url)}](<${url}>)` : `${content} (link omitted: unsupported URL)`;
            }
            case 'code': return markdown ? `\`${content}\`` : content;
            case 'strong': case 'b': return markdown ? `**${content}**` : content;
            case 'em': case 'i': return markdown ? `*${content}*` : content;
            case 'li': return markdown ? `- ${content.trim()}\n` : `${content}\n`;
            case 'p': case 'div': case 'pre': case 'ul': case 'ol': case 'figure': case 'figcaption':
                return `\n${content}\n`;
            default: return content;
        }
    }
    return render(parseFragment(html)).replace(/\n{3,}/g, '\n\n').trim();
}

function fieldEnd(marker: Marker, boundary: number): number {
    // Stop at the next label or the end of the current paragraph or preformatted block.
    // This keeps unrelated text out of the expected answer.
    let parent = marker.node.parentNode;
    while (parent && isElement(parent)) {
        if (['pre', 'p'].includes(parent.tagName)) {
            const location = parent.sourceCodeLocation;
            return Math.min(boundary, location?.endTag?.startOffset ?? location?.endOffset ?? boundary);
        }
        parent = parent.parentNode;
    }
    return boundary;
}

// Split the description, examples and constraints at their headings before reading individual fields.
export function parseLeetCodeContent(html: string, sourceUrl: string): {
    description: string;
    examples: Array<{ input: string; output: string; explanation?: string }>;
    constraints: string[];
} {
    const document = parseFragment(html, { sourceCodeLocationInfo: true });
    const allMarkers = markers(document);
    const headings = allMarkers.filter(marker => marker.kind === 'example' || marker.kind === 'constraints');
    const firstHeading = headings[0];
    const description = htmlToText(html.slice(0, firstHeading ? start(firstHeading) : html.length), sourceUrl, true);
    const examples: Array<{ input: string; output: string; explanation?: string }> = [];
    const constraints: string[] = [];

    for (let index = 0; index < headings.length; index++) {
        const heading = headings[index];
        const boundary = headings[index + 1] ? start(headings[index + 1]) : html.length;
        if (heading.kind === 'constraints') {
            const fragment = parseFragment(html.slice(end(heading), boundary));
            // Use the first list under the constraints heading even when other tags surround it.
            const findList = (node: HtmlNode): HtmlElement | undefined => {
                if (isElement(node) && ['ul', 'ol'].includes(node.tagName)) return node;
                for (const child of children(node)) {
                    const found = findList(child);
                    if (found) return found;
                }
                return undefined;
            };
            const list = findList(fragment);
            if (list) for (const node of list.childNodes) {
                if (isElement(node) && node.tagName === 'li') {
                    // Keep exponents and subscripts readable when turning a constraint into one line of text.
                    const renderNode = (item: HtmlNode): string => {
                        if ('value' in item) return item.value;
                        const content = children(item).map(renderNode).join('');
                        if (!isElement(item)) return content;
                        if (item.tagName === 'sup') return mathSuffix(content, '^');
                        if (item.tagName === 'sub') return mathSuffix(content, '_');
                        if (item.tagName === 'br') return ' ';
                        return content;
                    };
                    const constraint = renderNode(node).replace(/\s+/g, ' ').trim();
                    if (constraint) constraints.push(constraint);
                }
            }
            continue;
        }
        // Require one input and one output in order so ambiguous labels cannot produce a misleading test.
        const fields = allMarkers.filter(marker => start(marker) >= end(heading) && start(marker) < boundary &&
            !['example', 'constraints'].includes(marker.kind));
        if (fields.length < 2 || fields.length > 3 || fields[0].kind !== 'input' || fields[1].kind !== 'output' ||
            (fields[2] && fields[2].kind !== 'explanation')) {
            throw new Error(`Example ${heading.number} has ambiguous Input/Output/Explanation labels; import was not saved`);
        }
        const input = htmlToText(html.slice(end(fields[0]), fieldEnd(fields[0], start(fields[1]))), sourceUrl);
        const output = htmlToText(html.slice(end(fields[1]), fieldEnd(fields[1], fields[2] ? start(fields[2]) : boundary)), sourceUrl);
        if (!output) throw new Error(`Example ${heading.number} has an incomplete input or expected output`);
        const explanation = fields[2]
            ? htmlToText(html.slice(end(fields[2]), boundary), sourceUrl, true) : undefined;
        examples.push({ input, output, ...(explanation ? { explanation } : {}) });
    }
    return { description, examples, constraints };
}
