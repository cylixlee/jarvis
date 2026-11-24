import { render } from 'solid-js/web';
import { enableKatex, enableMermaid } from 'markstream-solid';

// markstream's stylesheet must load before ours so app-level overrides win
// ties on specificity (it declares `.footnote-node { display: flex }` etc.).
import 'markstream-solid/index.css';
import 'katex/dist/katex.min.css';
import '@/styles/app.css';

import App from './App';

enableKatex(() => import('katex').then((module) => module.default));
enableMermaid(() => import('mermaid').then((module) => module.default));

render(() => <App />, document.getElementById('root')!);
