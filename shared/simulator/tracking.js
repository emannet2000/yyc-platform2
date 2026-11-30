import {loadPractice, receiverTracking} from './practice-session.js';

function render() {
  const {status, position, eta, updates} = receiverTracking(loadPractice());
  document.getElementById('tracking-status').textContent = status;
  document.getElementById('tracking-position').textContent = position;
  document.getElementById('tracking-eta').textContent = eta;
  document.getElementById('tracking-empty').hidden = updates.length > 0;
  document.getElementById('tracking-updates').replaceChildren(...updates.map(text => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
}

window.addEventListener('storage', render);
window.addEventListener('pageshow', render);
render();
