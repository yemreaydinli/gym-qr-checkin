// Merkezi hata yakalayıcı - beklenmeyen hatalarda tutarlı JSON yanıtı döner.
function errorHandler(err, req, res, next) {
  if (process.env.NODE_ENV !== 'test') {
    console.error(err);
  }

  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Geçersiz JSON gövdesi.' });
  }

  if (err.name === 'MulterError') {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Fotoğraf boyutu en fazla 5 MB olabilir.' });
    }
    return res.status(400).json({ error: 'Dosya yükleme hatası: ' + err.message });
  }

  if (err.code === '22P02') {
    return res.status(400).json({ error: 'Geçersiz veri veya kimlik formatı.' });
  }

  const status = err.status || 500;
  const message = process.env.NODE_ENV === 'production' && status === 500
    ? 'Sunucu hatası oluştu.'
    : err.message || 'Sunucu hatası oluştu.';

  res.status(status).json({ error: message });
}

module.exports = { errorHandler };
