import { visit } from 'unist-util-visit';
import type { Parent, Root, RootContent } from 'mdast';

// Store each language and its code together so React can render one tab per language.
interface CodeGroup extends Parent {
    type: 'codeGroup';
    children: [];
    data: {
        hName: string;
        hProperties: { languages: string };
    };
}

declare module 'mdast' {
    // Allow a group of examples at the top level of a Markdown document.
    interface RootContentMap {
        codeGroup: CodeGroup;
    }
    // Allow the same tabs inside a block such as a list item.
    interface BlockContentMap {
        codeGroup: CodeGroup;
    }
}

// Group neighboring code blocks into tabs when each has a different language label.
export default function remarkCodeGroup() {
    return (tree: Root) => {
        visit(tree, node => {
            if (!('children' in node)) return;
            const parent = node as Parent;
            const children = parent.children;
            let replacement: RootContent[] | undefined;
            let index = 0;

            while (index < children.length) {
                const child = children[index];
                if (child.type !== 'code' || !child.lang) {
                    replacement?.push(child);
                    index += 1;
                    continue;
                }

                const start = index;
                const group: { lang: string; value: string }[] = [];
                const languages = new Set<string>();
                while (index < children.length) {
                    const current = children[index];
                    // Start a new group if the same language appears again.
                    if (current.type !== 'code' || !current.lang || languages.has(current.lang)) break;
                    group.push({ lang: current.lang, value: current.value });
                    languages.add(current.lang);
                    index += 1;
                }

                if (group.length > 1) {
                    replacement ??= children.slice(0, start);
                    replacement.push({
                        type: 'codeGroup',
                        data: {
                            hName: 'code-group',
                            hProperties: { languages: JSON.stringify(group) },
                        },
                        children: [],
                    });
                } else {
                    // Keep the original block so its source position and plugin data survive.
                    replacement?.push(child);
                }
            }

            // Replace the child list only if we grouped at least two code blocks.
            if (replacement) parent.children = replacement;
        });
    };
}
