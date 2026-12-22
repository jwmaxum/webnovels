/* Shared manuscript renderer for owner preview and the public reader. */
(function() {
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  function render(body, comment, snapshot, onParagraph) {
    const text = String(snapshot?.content ?? '').replace(/\r\n?/g, '\n');
    const version = String(snapshot?.version ?? '');
    const fragment = document.createDocumentFragment();
    const formatted=window.ManuscriptDocument?.valid(snapshot?.contentDocument,text)?snapshot.contentDocument:null;
    text.split('\n\n').forEach((part, index) => {
      const paragraph = formatted?window.ManuscriptDocument.paragraph(formatted.paragraphs[index]):document.createElement('p');
      paragraph.className = 'reader-paragraph';
      paragraph.dir = 'auto';
      paragraph.dataset.paragraphIndex = String(index);
      paragraph.style.whiteSpace = 'pre-wrap';
      if (!formatted) { if (part) paragraph.textContent = part; else paragraph.append(document.createElement('br')); }
      if (onParagraph) paragraph.addEventListener('click', () => onParagraph(index, part, version));
      fragment.append(paragraph);
    });
    body.replaceChildren(fragment);
    if (comment) {
      comment.replaceChildren();
      comment.removeAttribute?.('data-i18n');
      const strong = document.createElement('strong');
      if (snapshot?.localizeReaderNote && window.ReaderI18n) window.ReaderI18n.text(strong, '작가의 말: ');
      else strong.textContent = interfaceCopy('작가의 말: ');
      const note = document.createElement('bdi');
      note.textContent = String(snapshot?.authorComment ?? '');
      comment.append(strong, note);
    }
  }
  window.ReaderContent = Object.freeze({render});
})();
