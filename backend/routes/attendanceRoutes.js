/**
 * attendanceRoutes.js — CRUD endpoints for teacher attendance management.
 *
 * Endpoints
 * ---------
 * POST   /punch      - Record a single punch (CHECK_IN / CHECK_OUT)
 * POST   /batch-sync - Batch-record multiple punches at once
 * GET    /today      - Full attendance status for today (all teachers)
 * POST   /leave      - Mark a teacher as ON_LEAVE
 * GET    /report/:date - Attendance for a specific date
 *
 * All file I/O goes through dataManager; all logging goes through logger.
 *
 * CommonJS module — exports an Express Router.
 */

const express = require('express');
const path = require('path');
const { readJSON, writeJSON, getToday } = require('../utils/dataManager');
const { log } = require('../middleware/logger');

const router = express.Router();

// ---------------------------------------------------------------------------
// Path constants (relative to project root)
// ---------------------------------------------------------------------------
const DATA_DIR        = path.join(__dirname, '..', 'data');
const ATTENDANCE_FILE = path.join(DATA_DIR, 'attendance.json');
const TEACHERS_FILE   = path.join(DATA_DIR, 'teachers.json');
const LEAVES_FILE     = path.join(DATA_DIR, 'leaves.json');

function isDateString(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function eachDateInRange(startDate, endDate, callback) {
  const cursor = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);
  while (cursor <= end) {
    callback(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
}

function getRegisteredLeaveFor(teacherId, date) {
  const leaves = readJSON(LEAVES_FILE, []);
  return Array.isArray(leaves)
    ? leaves.find(leave => leave.teacherId === teacherId && leave.startDate <= date && leave.endDate >= date) || null
    : null;
}

// ---------------------------------------------------------------------------
// POST /punch
// ---------------------------------------------------------------------------
/**
 * Record a single attendance punch.
 *
 * Body: { deviceId, teacherId, timestamp, punchType }
 *   - punchType must be "CHECK_IN" or "CHECK_OUT"
 *
 * The punch is stored under today's date key in attendance.json.
 */
router.post('/punch', (req, res) => {
  try {
    const { deviceId, teacherId, timestamp, punchType } = req.body;

    // --- Validate required fields -------------------------------------------
    if (!teacherId || !punchType) {
      log('WARN', 'Punch request missing required fields', { method: 'POST', url: '/punch' });
      return res.status(400).json({ success: false, error: 'teacherId and punchType are required' });
    }

    if (!['CHECK_IN', 'CHECK_OUT'].includes(punchType)) {
      return res.status(400).json({ success: false, error: 'punchType must be CHECK_IN or CHECK_OUT' });
    }

    // --- Validate teacher exists --------------------------------------------
    const teachers = readJSON(TEACHERS_FILE, []);
    const teacher = Array.isArray(teachers)
      ? teachers.find(t => t.id === teacherId)
      : null;

    if (!teacher) {
      log('WARN', `Punch rejected — unknown teacherId: ${teacherId}`);
      return res.status(404).json({ success: false, error: `Teacher ${teacherId} not found` });
    }

    // --- Record the punch ---------------------------------------------------
    const today = req.body.date || getToday();
    if (!isDateString(today)) {
      return res.status(400).json({ success: false, error: 'date must be a valid YYYY-MM-DD value' });
    }
    const attendance = readJSON(ATTENDANCE_FILE);

    if (!attendance[today]) attendance[today] = {};
    const leaves = readJSON(LEAVES_FILE, []);
    const activeLeave = Array.isArray(leaves) && leaves.some(leave => leave.teacherId === teacherId && leave.startDate <= today && leave.endDate >= today);
    if (activeLeave || attendance[today][teacherId]?.status === 'ON_LEAVE') {
      return res.status(409).json({ success: false, error: 'Teacher has registered leave for today; punch was not recorded' });
    }

    // Derive a human-friendly punch time from the provided punchTime, timestamp, or now
    let punchTime = req.body.punchTime;
    if (!punchTime) {
      const punchDate = timestamp ? new Date(timestamp) : new Date();
      punchTime = `${String(punchDate.getHours()).padStart(2, '0')}:${String(punchDate.getMinutes()).padStart(2, '0')}`;
    }

    attendance[today][teacherId] = {
      status: 'PRESENT',
      punchTime,
      punchType,
      deviceId: deviceId || 'MANUAL',
      recordedAt: new Date().toISOString(),
    };

    writeJSON(ATTENDANCE_FILE, attendance);

    log('INFO', `Punch recorded — ${teacher.name} (${teacherId}) ${punchType} at ${punchTime}`, {
      method: 'POST', url: '/punch',
    });

    return res.status(200).json({
      success: true,
      message: `${punchType} recorded for ${teacher.name}`,
      data: {
        teacherId,
        teacherName: teacher.name,
        department: teacher.department,
        punchType,
        punchTime,
        date: today,
      },
    });
  } catch (err) {
    log('ERROR', `Punch error: ${err.message}`);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// ---------------------------------------------------------------------------
// POST /batch-sync
// ---------------------------------------------------------------------------
/**
 * Batch-import punches for a given date.
 *
 * Body: { date, punches: [{ teacherId, time }] }
 */
router.post('/batch-sync', (req, res) => {
  try {
    let { date, punches, replace = true } = req.body;
    if (!date) date = getToday();

    if (!Array.isArray(punches)) {
      return res.status(400).json({ success: false, error: 'punches[] array is required' });
    }
    if (!isDateString(date)) {
      return res.status(400).json({ success: false, error: 'date must be a valid YYYY-MM-DD value' });
    }
    if (punches.some(punch => !punch || typeof punch !== 'object' || !punch.teacherId)) {
      return res.status(400).json({ success: false, error: 'Each punch must include a teacherId' });
    }

    const teachers = readJSON(TEACHERS_FILE, []);
    const attendance = readJSON(ATTENDANCE_FILE);
    const registeredLeaves = readJSON(LEAVES_FILE, []);

    if (!attendance[date]) attendance[date] = {};

    const punchedIds = new Set(punches.map(p => p.teacherId));

    // When replace is true (default):
    // Remove old PRESENT punches for teachers who are not in the current punches list.
    // Retain ON_LEAVE entries if any.
    if (replace) {
      for (const tId of Object.keys(attendance[date])) {
        if (!punchedIds.has(tId)) {
          const isRegisteredLeave = Array.isArray(registeredLeaves)
            && registeredLeaves.some(leave => leave.teacherId === tId && leave.startDate <= date && leave.endDate >= date);
          if (attendance[date][tId].status !== 'ON_LEAVE' && !isRegisteredLeave) {
            delete attendance[date][tId];
          }
        }
      }
    }

    let recorded = 0;
    let skipped  = 0;

    for (const punch of punches) {
      const teacher = Array.isArray(teachers)
        ? teachers.find(t => t.id === punch.teacherId)
        : null;

      if (!teacher) {
        skipped++;
        continue;
      }

      const isOnRegisteredLeave = Array.isArray(registeredLeaves) && registeredLeaves.some(leave => leave.teacherId === punch.teacherId && leave.startDate <= date && leave.endDate >= date);
      if (isOnRegisteredLeave || attendance[date][punch.teacherId]?.status === 'ON_LEAVE') {
        skipped++;
        continue;
      }

      attendance[date][punch.teacherId] = {
        status: 'PRESENT',
        punchTime: punch.time || '--:--',
        punchType: 'CHECK_IN',
        deviceId: 'BATCH_SYNC',
        recordedAt: new Date().toISOString(),
      };
      recorded++;
    }

    writeJSON(ATTENDANCE_FILE, attendance);

    log('INFO', `Batch sync for ${date}: ${recorded} recorded, ${skipped} skipped (replace: ${replace})`, {
      method: 'POST', url: '/batch-sync',
    });

    return res.status(200).json({
      success: true,
      date,
      recorded,
      skipped,
      total: punches.length,
    });
  } catch (err) {
    log('ERROR', `Batch sync error: ${err.message}`);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// ---------------------------------------------------------------------------
// GET /today
// ---------------------------------------------------------------------------
/**
 * Full attendance board for today.
 *
 * Every teacher is listed; those without a punch are marked ABSENT.
 */
router.get('/today', (req, res) => {
  try {
    const today      = getToday();
    const date       = req.query.date || today;
    if (!isDateString(date)) {
      return res.status(400).json({ success: false, error: 'date must be a valid YYYY-MM-DD value' });
    }
    const teachers   = readJSON(TEACHERS_FILE, []);
    const attendance = readJSON(ATTENDANCE_FILE);
    const todayData  = attendance[date] || {};

    const result = (Array.isArray(teachers) ? teachers : []).map(t => {
      const record = todayData[t.id];
      const registeredLeave = getRegisteredLeaveFor(t.id, date);
      const effectiveRecord = registeredLeave
        ? { status: 'ON_LEAVE', reason: registeredLeave.reason, punchTime: null, punchType: null }
        : record;
      return {
        id:          t.id,
        teacherId:   t.id,
        name:        t.name,
        teacherName: t.name,
        department:  t.department,
        subject:     t.subject,
        designation: t.designation || 'Faculty',
        status:      effectiveRecord ? effectiveRecord.status : 'ABSENT',
        punchTime:   effectiveRecord ? effectiveRecord.punchTime : null,
        punchType:   effectiveRecord ? effectiveRecord.punchType : null,
        reason:      effectiveRecord ? effectiveRecord.reason : null,
        isClassTeacher: Boolean(t.isClassTeacher),
        classTeacherOf: t.classTeacherOf || null,
      };
    });

    log('INFO', `Attendance requested for ${date} — ${result.length} teachers`);

    return res.status(200).json({ success: true, date, attendance: result });
  } catch (err) {
    log('ERROR', `Today attendance error: ${err.message}`);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// ---------------------------------------------------------------------------
// POST /leave
// ---------------------------------------------------------------------------
/**
 * Mark a teacher as ON_LEAVE.
 *
 * Body: { teacherId, date, reason }
 */
router.post('/leave', (req, res) => {
  try {
    let { teacherId, date, reason } = req.body;
    if (!date) date = getToday();

    if (!teacherId) {
      return res.status(400).json({ success: false, error: 'teacherId is required' });
    }

    const teachers = readJSON(TEACHERS_FILE, []);
    const teacher = Array.isArray(teachers)
      ? teachers.find(t => t.id === teacherId)
      : null;

    if (!teacher) {
      return res.status(404).json({ success: false, error: `Teacher ${teacherId} not found` });
    }

    if (!isDateString(date)) {
      return res.status(400).json({ success: false, error: 'date must be a valid YYYY-MM-DD value' });
    }

    const leaveRanges = readJSON(LEAVES_FILE, []);
    if (Array.isArray(leaveRanges) && leaveRanges.some(leave => leave.teacherId === teacherId && leave.startDate <= date && leave.endDate >= date)) {
      return res.status(409).json({ success: false, error: 'A registered leave range already covers this date' });
    }

    const attendance = readJSON(ATTENDANCE_FILE);
    if (!attendance[date]) attendance[date] = {};

    attendance[date][teacherId] = {
      status: 'ON_LEAVE',
      reason: reason || 'Unspecified',
      punchTime: null,
      punchType: null,
      recordedAt: new Date().toISOString(),
    };

    writeJSON(ATTENDANCE_FILE, attendance);

    log('INFO', `Leave recorded — ${teacher.name} (${teacherId}) on ${date}: ${reason || 'Unspecified'}`, {
      method: 'POST', url: '/leave',
    });

    return res.status(200).json({
      success: true,
      message: `${teacher.name} marked as ON_LEAVE for ${date}`,
      data: { teacherId, date, reason: reason || 'Unspecified' },
    });
  } catch (err) {
    log('ERROR', `Leave recording error: ${err.message}`);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// ---------------------------------------------------------------------------
// POST /leave-range and GET /leaves
// ---------------------------------------------------------------------------
router.get('/leaves', (req, res) => {
  try {
    const leaves = readJSON(LEAVES_FILE, []);
    const teachers = readJSON(TEACHERS_FILE, []);
    const teachersById = new Map((Array.isArray(teachers) ? teachers : []).map(teacher => [teacher.id, teacher]));
    const registeredLeaveIds = new Set((Array.isArray(leaves) ? leaves : []).map(leave => leave.id));
    return res.status(200).json({
      success: true,
      leaves: Array.isArray(leaves) ? leaves : [],
      singleDayLeaves: Object.entries(readJSON(ATTENDANCE_FILE))
        .flatMap(([date, day]) => Object.entries(day || {}).filter(([, record]) => record?.status === 'ON_LEAVE')
          .map(([teacherId, record]) => ({
            id: record.leaveId || `${teacherId}-${date}`,
            teacherId,
            startDate: date,
            endDate: date,
            reason: record.reason || 'Approved leave',
            ...(teachersById.get(teacherId) || {}),
          })))
        .filter(single => !registeredLeaveIds.has(single.id)),
    });
  } catch (err) {
    log('ERROR', `Leave list error: ${err.message}`);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.post('/leave-range', (req, res) => {
  try {
    const { teacherId, startDate, endDate, reason } = req.body;
    if (!teacherId || !isDateString(startDate) || !isDateString(endDate)) {
      return res.status(400).json({ success: false, error: 'teacherId and valid startDate/endDate (YYYY-MM-DD) are required' });
    }
    if (startDate > endDate) {
      return res.status(400).json({ success: false, error: 'Start date must be on or before end date' });
    }

    const teachers = readJSON(TEACHERS_FILE, []);
    const teacher = Array.isArray(teachers) ? teachers.find(item => item.id === teacherId) : null;
    if (!teacher) return res.status(404).json({ success: false, error: `Teacher ${teacherId} not found` });

    const leaves = readJSON(LEAVES_FILE, []);
    if (!Array.isArray(leaves)) {
      return res.status(500).json({ success: false, error: 'Leave registry data is invalid' });
    }
    const attendance = readJSON(ATTENDANCE_FILE);
    const overlap = leaves.find(existing => existing.teacherId === teacherId && startDate <= existing.endDate && endDate >= existing.startDate)
      || Object.entries(attendance).find(([date, day]) => date >= startDate && date <= endDate && day?.[teacherId]?.status === 'ON_LEAVE');
    if (overlap) {
      return res.status(409).json({ success: false, error: `This date range overlaps registered leave (${overlap.startDate} to ${overlap.endDate})` });
    }
    const leave = {
      id: `${teacherId}-${startDate}-${Date.now()}`,
      teacherId,
      teacherName: teacher.name,
      department: teacher.department,
      subjects: teacher.subjects || [teacher.department],
      designation: teacher.designation || 'Faculty',
      assignedClasses: teacher.assignedClasses || [],
      startDate,
      endDate,
      reason: (reason || '').trim() || 'Approved leave',
      recordedAt: new Date().toISOString(),
    };
    leaves.push(leave);

    if (!writeJSON(LEAVES_FILE, leaves)) {
      return res.status(500).json({ success: false, error: 'Could not save leave registration' });
    }

    log('INFO', `Leave registered — ${teacher.name} (${teacherId}) ${startDate} to ${endDate}`);
    return res.status(201).json({ success: true, message: `Leave registered for ${teacher.name}`, leave });
  } catch (err) {
    log('ERROR', `Leave registration error: ${err.message}`);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.delete('/leave-range/:id', (req, res) => {
  try {
    const leaves = readJSON(LEAVES_FILE, []);
    if (!Array.isArray(leaves)) {
      return res.status(500).json({ success: false, error: 'Leave registry data is invalid' });
    }

    const leaveIndex = leaves.findIndex(leave => leave.id === req.params.id);
    if (leaveIndex < 0) {
      return res.status(404).json({ success: false, error: 'Leave registration not found' });
    }

    const [removedLeave] = leaves.splice(leaveIndex, 1);
    if (!writeJSON(LEAVES_FILE, leaves)) {
      return res.status(500).json({ success: false, error: 'Could not remove leave registration' });
    }

    log('INFO', `Leave registration removed — ${removedLeave.teacherName} (${removedLeave.teacherId}) ${removedLeave.startDate} to ${removedLeave.endDate}`);
    return res.status(200).json({ success: true, message: `Leave registration removed for ${removedLeave.teacherName}`, leave: removedLeave });
  } catch (err) {
    log('ERROR', `Leave removal error: ${err.message}`);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// ---------------------------------------------------------------------------
// POST /absent
// ---------------------------------------------------------------------------
/**
 * Mark a teacher as ABSENT for a date.
 *
 * Body: { teacherId, date }
 */
router.post('/absent', (req, res) => {
  try {
    let { teacherId, date } = req.body;
    if (!date) date = getToday();

    if (!teacherId) {
      return res.status(400).json({ success: false, error: 'teacherId is required' });
    }

    if (!isDateString(date)) {
      return res.status(400).json({ success: false, error: 'date must be a valid YYYY-MM-DD value' });
    }

    const attendance = readJSON(ATTENDANCE_FILE);
    const registeredLeave = getRegisteredLeaveFor(teacherId, date);
    if (registeredLeave || attendance[date]?.[teacherId]?.status === 'ON_LEAVE') {
      return res.status(409).json({ success: false, error: 'Teacher has approved leave for this date' });
    }
    if (attendance[date] && attendance[date][teacherId]) {
      attendance[date][teacherId] = {
        status: 'ABSENT',
        punchTime: null,
        punchType: null,
        recordedAt: new Date().toISOString(),
      };
      writeJSON(ATTENDANCE_FILE, attendance);
    }

    log('INFO', `Teacher ${teacherId} marked as ABSENT for ${date}`);

    return res.status(200).json({
      success: true,
      message: `Teacher ${teacherId} marked as ABSENT for ${date}`,
      data: { teacherId, date, status: 'ABSENT' },
    });
  } catch (err) {
    log('ERROR', `Mark absent error: ${err.message}`);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// ---------------------------------------------------------------------------
// GET /report/:date
// ---------------------------------------------------------------------------
/**
 * Attendance report for a specific date.
 */
router.get('/report/:date', (req, res) => {
  try {
    const { date } = req.params;
    if (!isDateString(date)) {
      return res.status(400).json({ success: false, error: 'date must be a valid YYYY-MM-DD value' });
    }
    const teachers   = readJSON(TEACHERS_FILE, []);
    const attendance = readJSON(ATTENDANCE_FILE);
    const dayData    = attendance[date] || {};

    const result = (Array.isArray(teachers) ? teachers : []).map(t => {
      const record = dayData[t.id];
      const registeredLeave = getRegisteredLeaveFor(t.id, date);
      const effectiveRecord = registeredLeave
        ? { status: 'ON_LEAVE', reason: registeredLeave.reason, punchTime: null, punchType: null }
        : record;
      return {
        teacherId:   t.id,
        teacherName: t.name,
        department:  t.department,
        subject:     t.subject,
        status:      effectiveRecord ? effectiveRecord.status : 'ABSENT',
        punchTime:   effectiveRecord ? effectiveRecord.punchTime : null,
        punchType:   effectiveRecord ? effectiveRecord.punchType : null,
        reason:      effectiveRecord ? effectiveRecord.reason : null,
      };
    });

    log('INFO', `Attendance report requested for ${date}`);

    return res.status(200).json({ success: true, date, attendance: result });
  } catch (err) {
    log('ERROR', `Report error: ${err.message}`);
    return res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

module.exports = router;
