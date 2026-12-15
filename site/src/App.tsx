import { useEffect } from 'react';
import ClickSpark from './components/reactbits/ClickSpark';
import Ambient from './sections/Ambient';
import Nav from './sections/Nav';
import Hero from './sections/Hero';
import Bills from './sections/Bills';
import Works from './sections/Works';
import How from './sections/How';
import Triage from './sections/Triage';
import Agent from './sections/Agent';
import Recheck from './sections/Recheck';
import Features from './sections/Features';
import Jobs from './sections/Jobs';
import Pricing from './sections/Pricing';
import Questions from './sections/Questions';
import Manifesto from './sections/Manifesto';
import Footer from './sections/Footer';

export default function App() {
  useEffect(() => {
    // A direct link can arrive before React mounts the section. Let the text settle first.
    const { hash } = location;
    if (!hash) return;
    void document.fonts.ready.then(() => {
      if (location.hash === hash && window.scrollY === 0) {
        document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'instant' });
      }
    });
  }, []);

  return (
    <ClickSpark sparkColor={['#8fabf6', '#d8d8d8', '#8fbe9a']} sparkSize={9} sparkRadius={20} sparkCount={9} duration={450}>
      <div className="relative min-h-screen overflow-x-clip">
        <Ambient />
        <Nav />
        <main>
          <Hero />
          <Bills />
          <Works />
          <How />
          <Triage />
          <Agent />
          <Recheck />
          <Features />
          <Jobs />
          <Pricing />
          <Questions />
          <Manifesto />
        </main>
        <Footer />
      </div>
    </ClickSpark>
  );
}
