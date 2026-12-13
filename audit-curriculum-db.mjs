import pkg from 'pg';
const { Client } = pkg;

const client = new Client({
  host: '127.0.0.1',
  port: 5432,
  database: 'cogi_fw5',
  user: 'cogi_user',
  password: '123456@',
});

async function runAudit() {
  try {
    await client.connect();
    console.log('✓ Connected to PostgreSQL\n');

    // STEP 1: Tổng số bản ghi vật lý
    console.log('=== STEP 1: Total Physical Records ===');
    const tables = ['curriculum_sections', 'curriculum_source_locations', 'curriculum_import_mappings'];
    const recordCounts = {};
    
    for (const table of tables) {
      const res = await client.query(`SELECT COUNT(*) as cnt FROM ${table}`);
      const count = res.rows[0].cnt;
      recordCounts[table] = count;
      console.log(`${table}: ${count} records`);
    }
    console.log();

    // STEP 2: Số documentId duy nhất
    console.log('=== STEP 2: Unique documentIds (Draft/Published) ===');
    const docRes = await client.query(`
      SELECT 
        document_id, 
        COUNT(*) as cnt,
        string_agg(DISTINCT published_at::text, ', ' ORDER BY published_at::text) as states
      FROM curriculum_sections
      GROUP BY document_id
      ORDER BY cnt DESC
    `);
    console.log(`Total unique documentIds: ${docRes.rows.length}`);
    docRes.rows.slice(0, 10).forEach(row => {
      console.log(`  documentId: ${row.document_id}, sections: ${row.cnt}, published: ${row.states}`);
    });
    console.log();

    // STEP 3: Các nhóm bản ghi từ các lần import khác nhau
    console.log('=== STEP 3: Import Groups ===');
    const importRes = await client.query(`
      SELECT 
        source_document_id,
        COUNT(DISTINCT target_document_id) as unique_targets,
        COUNT(*) as total_mappings,
        string_agg(DISTINCT entity_type, ', ') as entity_types
      FROM curriculum_import_mappings
      GROUP BY source_document_id
      ORDER BY source_document_id
    `);
    console.log(`Total source documents: ${importRes.rows.length}`);
    importRes.rows.forEach(row => {
      console.log(`  sourceDocId: ${row.source_document_id}`);
      console.log(`    - unique targets: ${row.unique_targets}, total mappings: ${row.total_mappings}`);
      console.log(`    - entity types: ${row.entity_types}`);
    });
    console.log();

    // STEP 4: Truy vết các Section cụ thể
    console.log('=== STEP 4: Trace Specific Sections ===');
    const sections = ['SEC-V-3-G05', 'SEC-V-3-G06', 'SEC-V-3-G06-1', 'SEC-V-3-G06-1-1', 'SEC-V-3-G06-1-1-A', 'SEC-V-3-G07'];
    
    for (const sectionId of sections) {
      console.log(`\n--- Section: ${sectionId} ---`);
      
      // Tìm tất cả bản ghi section với import_key này
      const sectionRes = await client.query(`
        SELECT 
          id,
          document_id,
          parent_section_id,
          title,
          published_at,
          created_at,
          updated_at
        FROM curriculum_sections
        WHERE import_key = $1
        ORDER BY created_at
      `, [sectionId]);
      
      if (sectionRes.rows.length === 0) {
        console.log('  NOT FOUND');
        continue;
      }
      
      console.log(`  Found ${sectionRes.rows.length} version(s):`);
      sectionRes.rows.forEach((row, idx) => {
        console.log(`    [${idx}] ID: ${row.id}`);
        console.log(`        documentId: ${row.document_id}`);
        console.log(`        parent: ${row.parent_section_id || 'NULL'}`);
        console.log(`        title: ${row.title}`);
        console.log(`        published: ${row.published_at}`);
        console.log(`        created: ${row.created_at}, updated: ${row.updated_at}`);
      });
      
      // Tìm mapping
      const mappingRes = await client.query(`
        SELECT 
          id,
          source_document_id,
          import_key,
          target_document_id,
          created_at,
          updated_at
        FROM curriculum_import_mappings
        WHERE import_key = $1 AND entity_type = 'section'
      `, [sectionId]);
      
      if (mappingRes.rows.length > 0) {
        console.log(`  Mappings (${mappingRes.rows.length}):`);
        mappingRes.rows.forEach((row, idx) => {
          console.log(`    [${idx}] sourceDocId: ${row.source_document_id} -> targetDocId: ${row.target_document_id}`);
          console.log(`         created: ${row.created_at}, updated: ${row.updated_at}`);
        });
      } else {
        console.log('  NO MAPPINGS FOUND');
      }
    }
    console.log();

    // STEP 5: Kiểm tra quan hệ parent-child
    console.log('=== STEP 5: Parent-Child Relationships ===');
    
    // Kiểm tra xem có bao nhiêu section con của lớp 6
    const childrenRes = await client.query(`
      SELECT DISTINCT parent_section_id
      FROM curriculum_sections
      WHERE import_key LIKE 'SEC-V-3-G06%'
      AND parent_section_id IS NOT NULL
      GROUP BY parent_section_id
    `);
    
    console.log(`Sections with parent starting with SEC-V-3-G06: ${childrenRes.rows.length}`);
    childrenRes.rows.forEach(row => {
      console.log(`  Parent: ${row.parent_section_id}`);
    });
    console.log();

    // STEP 6: Kiểm tra duplicate mapping
    console.log('=== STEP 6: Duplicate Mappings Check ===');
    const dupRes = await client.query(`
      SELECT 
        source_document_id, 
        entity_type, 
        import_key,
        COUNT(*) as cnt
      FROM curriculum_import_mappings
      GROUP BY source_document_id, entity_type, import_key
      HAVING COUNT(*) > 1
    `);
    
    if (dupRes.rows.length === 0) {
      console.log('No duplicate mappings found');
    } else {
      console.log(`Found ${dupRes.rows.length} duplicate mappings:`);
      dupRes.rows.forEach(row => {
        console.log(`  ${row.entity_type} | ${row.import_key} | sourceDocId: ${row.source_document_id} (${row.cnt} mappings)`);
      });
    }
    console.log();

    // STEP 7: Kiểm tra mismatch parent version
    console.log('=== STEP 7: Parent-Child Version Mismatch ===');
    const mismatchRes = await client.query(`
      SELECT 
        c.import_key as child_key,
        c.document_id as child_doc,
        p.import_key as parent_key,
        p.document_id as parent_doc,
        c.parent_section_id,
        COUNT(*) as cnt
      FROM curriculum_sections c
      LEFT JOIN curriculum_sections p ON c.parent_section_id = p.id
      WHERE c.parent_section_id IS NOT NULL
      AND c.document_id != p.document_id
      AND c.import_key LIKE 'SEC-V-3-G%'
      GROUP BY c.import_key, c.document_id, p.import_key, p.document_id, c.parent_section_id
      LIMIT 20
    `);
    
    if (mismatchRes.rows.length === 0) {
      console.log('No parent-child version mismatches found');
    } else {
      console.log(`Found ${mismatchRes.rows.length} potential mismatches:`);
      mismatchRes.rows.forEach(row => {
        console.log(`  Child: ${row.child_key} (doc ${row.child_doc})`);
        console.log(`  -> Parent: ${row.parent_key} (doc ${row.parent_doc})`);
      });
    }

    await client.end();
  } catch (error) {
    console.error('Database error:', error.message);
    await client.end();
    process.exit(1);
  }
}

runAudit();
