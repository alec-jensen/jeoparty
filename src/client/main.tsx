import { render } from 'preact';
import '@fontsource/anton/400.css';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/700.css';
import './styles.css';
import { Home } from './Home.tsx';
import { Party } from './Party.tsx';
import { Tv } from './Tv.tsx';

function App() {
  const [, page, code] = location.pathname.split('/');
  if (page === 'p' && code) return <Party code={code.toUpperCase()} />;
  if (page === 'tv' && code) return <Tv code={code.toUpperCase()} />;
  return <Home />;
}

render(<App />, document.getElementById('app')!);
