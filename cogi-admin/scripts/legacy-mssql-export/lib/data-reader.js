function escapeSqlString(value) {
  return String(value || '').replace(/'/g, "''");
}

function normalizeLimit(limit) {
  if (limit === undefined || limit === null || limit === '') return null;
  const parsed = Number(limit);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error('--limit phải là số nguyên dương.');
  }
  return parsed;
}

async function listSubjects(client) {
  return client.query(`
    SELECT
      s.MaMon,
      s.TenMon,
      COUNT(q.CauHoiId) AS TotalQuestions,
      SUM(CASE WHEN ISNULL(q.LaTuLuan, 0) = 0 THEN 1 ELSE 0 END) AS ObjectiveQuestions,
      SUM(CASE WHEN ISNULL(q.LaTuLuan, 0) = 1 THEN 1 ELSE 0 END) AS EssayQuestions
    FROM dbo.tn_MonHoc s
    LEFT JOIN dbo.tn_CauHoi q ON q.MaMon = s.MaMon
    GROUP BY s.MaMon, s.TenMon
    ORDER BY s.MaMon ASC
  `);
}

async function getSubject(client, subjectCode) {
  const code = escapeSqlString(subjectCode);
  const rows = await client.query(`
    SELECT TOP 1 MaMon, TenMon, KhoiLuongTichLuy
    FROM dbo.tn_MonHoc
    WHERE MaMon = N'${code}'
    ORDER BY MaMon
  `);
  return rows?.[0] || null;
}

async function getDifficultyCatalog(client, subjectCode) {
  const code = escapeSqlString(subjectCode);
  return client.query(`
    SELECT DoKhoId, TenHienThi, MaMonHoc, UniTitle
    FROM dbo.tn_DoKho
    WHERE MaMonHoc = N'${code}'
    ORDER BY DoKhoId ASC
  `);
}

async function getKnowledgeCatalog(client, subjectCode) {
  const code = escapeSqlString(subjectCode);
  return client.query(`
    SELECT PhanLoaiKienThucId, TenHienThi, MaMonHoc, UniTitle
    FROM dbo.tn_PhanLoaiKienThuc
    WHERE MaMonHoc = N'${code}'
    ORDER BY PhanLoaiKienThucId ASC
  `);
}

async function getQuestionsBySubject(client, subjectCode, limit = null) {
  const code = escapeSqlString(subjectCode);
  const normalizedLimit = normalizeLimit(limit);
  const topClause = normalizedLimit ? `TOP (${normalizedLimit})` : '';
  return client.query(`
    SELECT ${topClause}
      CauHoiId,
      MaMon,
      PhanLoaiKienThucId,
      DoKhoId,
      NoiDung,
      LaChonNhieu,
      LaTuLuan,
      Diem,
      DaoDapAn,
      TrangThai,
      ThoiDiemCapNhatCuoi,
      UserName,
      GhiChu
    FROM dbo.tn_CauHoi
    WHERE MaMon = N'${code}'
    ORDER BY CauHoiId ASC
  `);
}

async function getOptionsByQuestionIds(client, questionIds) {
  const ids = Array.isArray(questionIds) ? questionIds.map((id) => Number(id)).filter((id) => Number.isInteger(id)) : [];
  if (ids.length === 0) return [];

  const batchSize = 1000;
  const rows = [];
  for (let index = 0; index < ids.length; index += batchSize) {
    const chunk = ids.slice(index, index + batchSize);
    const inClause = chunk.join(', ');
    const batchRows = await client.query(`
      SELECT
        PhuongAnId,
        CauHoiId,
        NoiDung,
        LaPhuongAnDung,
        ThoiDiemCapNhatCuoi
      FROM dbo.tn_PhuongAnTraLoi
      WHERE CauHoiId IN (${inClause})
      ORDER BY CauHoiId ASC, PhuongAnId ASC
    `);
    rows.push(...batchRows);
  }
  return rows;
}

module.exports = {
  listSubjects,
  getSubject,
  getDifficultyCatalog,
  getKnowledgeCatalog,
  getQuestionsBySubject,
  getOptionsByQuestionIds,
};
