import { useEffect, useRef, useState } from 'react';
import { drawReportPoster } from './reportPoster.js';
import { formatTextReport } from './helpers.js';

export default function PosterModal({ state, onClose, onCopy }) {
  const canvasRef = useRef(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (canvasRef.current) drawReportPoster(canvasRef.current, state);
  }, [state]);

  async function copyReport() {
    await onCopy(formatTextReport(state));
    setMessage('文字战报已复制，可以发到微信群了');
  }

  function download() {
    canvasRef.current?.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `CourtFlow-${state.room.roomCode}-战报.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage('2 倍高清 PNG 已生成');
    }, 'image/png');
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal poster-modal" role="dialog" aria-modal="true" aria-labelledby="poster-title">
        <header className="modal-header">
          <div><span className="eyebrow">REPORT STUDIO</span><h2 id="poster-title">赛后战报长图</h2></div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="关闭战报">×</button>
        </header>
        <div className="poster-preview"><canvas ref={canvasRef} aria-label="赛后战报图片预览" /></div>
        {message && <p className="inline-success" role="status">{message}</p>}
        <div className="modal-actions two-columns">
          <button className="button primary" type="button" onClick={download}>下载高清 PNG</button>
          <button className="button secondary" type="button" onClick={copyReport}>复制文字战报发微信群</button>
        </div>
      </section>
    </div>
  );
}
