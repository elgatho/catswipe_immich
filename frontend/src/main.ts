import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { trackModality } from './modules/ui/modality';

trackModality();

mount(App, { target: document.getElementById('app')! });
