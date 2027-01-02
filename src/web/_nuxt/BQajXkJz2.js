var e=`.tiptap,
.rabbix {
    user-select: text !important;
    -webkit-user-select: text !important;
    -webkit-user-drag: auto !important;
    padding: 2.13em 2.67em;
    line-height: 1.8;
    word-wrap: break-word;
    outline: none;
    font-size: 15px;
}

.tiptap,
.rabbix * {
    user-select: auto !important;
}

/* 禁用拼写/语法检查的红色波浪线（覆盖浏览器 UA 的 ::spelling-error / ::grammar-error 样式） */
.tiptap ::spelling-error,
.tiptap ::grammar-error,
.rabbix ::spelling-error,
.rabbix ::grammar-error {
    text-decoration: none !important;
}

.tiptap ::selection,
.rabbix ::selection {
    border-radius: 0.8em;
    background: rgba(var(--aurora-primary), 0.16);
}

.tiptap>p,
.tiptap>ul,
.tiptap>ol,
.tiptap>blockquote,
.tiptap>hr,
.rabbix>p,
.rabbix>ul,
.rabbix>ol,
.rabbix>blockquote,
.rabbix>hr {
    margin: 0 0 1.2em 0;
}

.tiptap>p:last-child,
.tiptap>ul:last-child,
.tiptap>ol:last-child,
.tiptap>blockquote:last-child,
.tiptap>hr:last-child,
.rabbix>p:last-child,
.rabbix>ul:last-child,
.rabbix>ol:last-child,
.rabbix>blockquote:last-child,
.rabbix>hr:last-child {
    margin-bottom: 0;
}

.tiptap h1,
.tiptap h2,
.tiptap h3,
.tiptap h4,
.tiptap h5,
.tiptap h6,
.rabbix h1,
.rabbix h2,
.rabbix h3,
.rabbix h4,
.rabbix h5,
.rabbix h6 {
    margin-top: 1.2em;
    margin-bottom: 0.6em;
    color: inherit;
    font-weight: 600;
    font-family: inherit;
    line-height: 1.35;
}

.tiptap h1:first-child,
.tiptap h2:first-child,
.tiptap h3:first-child,
.tiptap h4:first-child,
.tiptap h5:first-child,
.tiptap h6:first-child,
.rabbix h1:first-child,
.rabbix h2:first-child,
.rabbix h3:first-child,
.rabbix h4:first-child,
.rabbix h5:first-child,
.rabbix h6:first-child {
    margin-top: 0;
}

.tiptap h1:last-child,
.tiptap h2:last-child,
.tiptap h3:last-child,
.tiptap h4:last-child,
.tiptap h5:last-child,
.tiptap h6:last-child,
.rabbix h1:last-child,
.rabbix h2:last-child,
.rabbix h3:last-child,
.rabbix h4:last-child,
.rabbix h5:last-child,
.rabbix h6:last-child {
    margin-bottom: 0;
}

.tiptap h1,
.rabbix h1 {
    font-size: 2em;
}

.tiptap h2,
.rabbix h2 {
    font-size: 1.8em;
}

.tiptap h3,
.rabbix h3 {
    font-size: 1.6em;
}

.tiptap h4,
.rabbix h4 {
    font-size: 1.4em;
}

.tiptap h5,
.rabbix h5 {
    font-size: 1.2em;
}

.tiptap h6,
.rabbix h6 {
    font-size: 1.1em;
}

.tiptap strong,
.rabbix strong {
    font-weight: bold;
    color: rgba(var(--aurora-primary), 0.96);
}

.tiptap s,
.rabbix s {
    text-decoration: line-through;
}

.tiptap blockquote,
.rabbix blockquote {
    margin: 1em 3em 1em 2em;
    padding-left: 1em;
    font-weight: 400;
    border-left: 0.27em solid rgba(var(--aurora-text), 0.12);
}

@media only screen and (max-width: 599.9px) {

    .tiptap blockquote,
    .rabbix blockquote {
        margin: 1em 0;
    }
}

.tiptap blockquote:last-child,
.rabbix blockquote:last-child {
    margin-bottom: 0;
}

.tiptap ul,
.rabbix ul {
    padding-left: 2em;
    list-style: disc;
}

.tiptap ol,
.rabbix ol {
    padding-left: 2em;
    list-style: decimal;
}

.tiptap li::marker,
.rabbix li::marker {
    color: rgb(var(--aurora-primary));
}

.tiptap li ul,
.tiptap li ol,
.rabbix li ul,
.rabbix li ol {
    margin: 0 0;
}

.tiptap li ul,
.rabbix li ul {
    list-style: circle;
}

.tiptap ul[data-type="taskList"],
.rabbix ul[data-type="taskList"] {
    padding-left: 0;
    list-style: none;
}

.tiptap ul[data-type="taskList"] li,
.rabbix ul[data-type="taskList"] li {
    list-style: none;
}

.tiptap hr,
.rabbix hr {
    height: 0.67em;
    margin-bottom: 0.8em;
    border: none;
    border-bottom: 0.07em solid rgba(var(--aurora-text), 0.12);
}

.tiptap code,
.rabbix code {
    padding: 0.13em 0.4em;
    color: rgb(var(--aurora-primary));
    background-color: rgba(var(--aurora-text), 0.06);
    border-radius: 0.13em;
    font-family: Consolas, Courier, 'Courier New', monospace;
}

.tiptap pre,
.rabbix pre {
    padding: 0.8em 1.07em;
    overflow-x: auto;
    border: 0.07em solid rgba(var(--aurora-text), 0.12);
    border-radius: 0.53em;
    background: rgb(var(--aurora-background-grey));
    -webkit-overflow-scrolling: touch;
}

.tiptap pre code,
.rabbix pre code {
    padding: 0;
    color: inherit;
    font-size: inherit;
    line-height: 1.7;
    background-color: transparent;
    border-radius: 0;
}

/* 导出 HTML 的行号：代码渲染为 span.line 结构，用 CSS 计数器显示行号 */
.tiptap pre code,
.rabbix pre code {
    counter-reset: code-line;
}

.tiptap pre code .line,
.rabbix pre code .line {
    display: block;
}

.tiptap pre code .line::before,
.rabbix pre code .line::before {
    counter-increment: code-line;
    content: counter(code-line);
    display: inline-block;
    width: 2.2em;
    margin-right: 1em;
    text-align: right;
    color: rgba(var(--aurora-text), 0.35);
    user-select: none;
}

/* 导出 HTML 的高亮行：.line 为 block，背景铺满整行 */
.tiptap pre code .code-block-line--highlight,
.rabbix pre code .code-block-line--highlight {
    background: rgba(var(--aurora-primary), 0.12);
}

.tiptap a,
.rabbix a {
    color: rgb(var(--aurora-primary));
    text-decoration: none;
}

.tiptap a:not(.aurora-button):hover,
.rabbix a:not(.aurora-button):hover {
    text-decoration: underline;
}

.tiptap mark,
.rabbix mark {
    margin: 0 0.33em;
    padding: 0.13em;
    background: #fffdd1;
    border-bottom: 0.07em solid #ffedce;
}

.tiptap img,
.tiptap video,
.rabbix img,
.rabbix video {
    max-width: 100%;
}

/* Placeholder style */
.tiptap p.is-empty::before,
.rabbix p.is-empty::before {
    content: attr(data-placeholder);
    float: left;
    color: rgba(var(--aurora-text), 0.3);
    pointer-events: none;
    height: 0;
}`;export{e as default};