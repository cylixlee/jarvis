import { render } from 'solid-js/web';
import '@/styles/app.css';

import App from './App';

// Replace the static boot placeholder only once the app is ready to mount.
document.getElementById('boot')?.remove();
render(() => <App />, document.getElementById('root')!);
