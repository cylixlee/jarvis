import { render } from 'solid-js/web';
import { enableKatex, enableMermaid } from 'markstream-solid';

import '@/styles/app.css';
import 'markstream-solid/index.css';
import 'katex/dist/katex.min.css';

import App from './App';

enableKatex(() => import('katex').then((module) => module.default));
enableMermaid(() => import('mermaid').then((module) => module.default));

render(() => <App />, document.getElementById('root')!);
