import React, { useState, useEffect } from 'react';
import { getAllTeachers, punchAttendance, markLeave, markAbsent, batchSync, createTeacher, getTodayAttendance, registerLeaveRange, getLeaveRanges, removeLeaveRange } from '../services/api';
import { ShieldCheck, UserPlus, UserCheck, Zap, CheckSquare, Square, Search, Filter, RefreshCw, Clock, Lock, Key, Eye, EyeOff, LogOut, CalendarDays, Trash2 } from 'lucide-react';

const ADMIN_SECRET = 'admin123';

export default function AdminPanelPage() {
  // Authentication State
  const [isUnlocked, setIsUnlocked] = useState(() => {
    return sessionStorage.getItem('admin_unlocked') === 'true';
  });
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState('');

  const [activeTab, setActiveTab] = useState('batch'); // batch | single | newTeacher | leave
  const [teachers, setTeachers] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [attendanceDate, setAttendanceDate] = useState('');
  const [loading, setLoading] = useState(false);

  // Custom Batch State
  const [selectedForBatch, setSelectedForBatch] = useState(new Set());
  const [batchSearch, setBatchSearch] = useState('');
  const [batchDeptFilter, setBatchDeptFilter] = useState('ALL');
  const [baseTime, setBaseTime] = useState('08:15');

  // Single Manual Punch State
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [punchStatus, setPunchStatus] = useState('PRESENT');
  const [punchTime, setPunchTime] = useState('08:15');
  const [leaveReason, setLeaveReason] = useState('Medical Leave');
  const [leaveStartDate, setLeaveStartDate] = useState('');
  const [leaveEndDate, setLeaveEndDate] = useState('');
  const [leaveRegistrations, setLeaveRegistrations] = useState([]);

  // New Teacher Form State
  const [newTeacher, setNewTeacher] = useState({
    id: '',
    name: '',
    department: 'Mathematics',
    subjects: 'Mathematics',
    designation: 'TGT',
    type: 'secondary',
    assignedClasses: '10A, 9A, 8A',
    contact: ''
  });

  const handleLogin = (e) => {
    e.preventDefault();
    if (passwordInput === ADMIN_SECRET) {
      setIsUnlocked(true);
      sessionStorage.setItem('admin_unlocked', 'true');
      setAuthError('');
      setPasswordInput('');
    } else {
      setAuthError('Access Denied: Invalid Administrative Password');
    }
  };

  const handleLogout = () => {
    setIsUnlocked(false);
    sessionStorage.removeItem('admin_unlocked');
  };

  const loadData = async () => {
    try {
      setLoading(true);
      const [tRes, aRes, leaveRes] = await Promise.all([
        getAllTeachers(),
        getTodayAttendance(attendanceDate || undefined),
        getLeaveRanges()
      ]);
      const tList = tRes.data?.teachers || (Array.isArray(tRes.data) ? tRes.data : []);
      const aList = aRes.data?.attendance || (Array.isArray(aRes.data) ? aRes.data : []);
      setTeachers(tList);
      setAttendance(aList);
      setLeaveRegistrations(leaveRes.data?.leaves || []);
      if (aRes.data?.date) setAttendanceDate(aRes.data.date);

      if (tList.length > 0 && !selectedTeacherId) {
        setSelectedTeacherId(tList[0].id);
      }

      // Default batch selection: all except T001 (Dr. Sharma) and T011 (Mr. Kumar) for realistic demo
      const initialSelected = new Set(
        tList.filter(t => t.id !== 'T001' && t.id !== 'T011').map(t => t.id)
      );
      setSelectedForBatch(initialSelected);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterLeave = async (e) => {
    e.preventDefault();
    if (!selectedTeacherId || !leaveStartDate || !leaveEndDate) return;
    if (leaveStartDate > leaveEndDate) {
      alert('The start date must be on or before the end date.');
      return;
    }
    try {
      setLoading(true);
      const result = await registerLeaveRange({
        teacherId: selectedTeacherId,
        startDate: leaveStartDate,
        endDate: leaveEndDate,
        reason: leaveReason,
      });
      alert(`${result.data?.message || 'Leave registered.'} The dashboard will show On Leave automatically for the selected dates; no batch punch is needed.`);
      await loadData();
    } catch (err) {
      alert('Leave registration failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  const handleRemoveLeave = async (leave) => {
    if (!window.confirm(`Remove approved leave for ${leave.teacherName} from ${leave.startDate} through ${leave.endDate}?`)) return;
    try {
      setLoading(true);
      await removeLeaveRange(leave.id);
      await loadData();
    } catch (err) {
      alert('Leave removal failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Batch Toggle Handlers
  const toggleTeacher = (id) => {
    const next = new Set(selectedForBatch);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedForBatch(next);
  };

  const handleSelectAll = () => {
    setSelectedForBatch(new Set(teachers.map(t => t.id)));
  };

  const handleDeselectAll = () => {
    setSelectedForBatch(new Set());
  };

  const handlePresetDemo = () => {
    // Dr. Sharma (Physics 12A) and Mr. Ramesh Kumar (Maths 10A) ABSENT
    const demoSet = new Set(teachers.filter(t => t.id !== 'T001' && t.id !== 'T011').map(t => t.id));
    setSelectedForBatch(demoSet);
  };

  // Run Custom Batch Punch
  const handleExecuteCustomBatch = async () => {
    const selectedTeacherIds = Array.from(selectedForBatch).filter(id => !onLeaveTeacherIds.has(id));
    if (selectedTeacherIds.length === 0) {
      if (!confirm('You have selected 0 available teachers. This will leave all non-leave teachers marked ABSENT. Continue?')) {
        return;
      }
    }

    try {
      setLoading(true);
      const [h, m] = baseTime.split(':').map(Number);

      const punches = selectedTeacherIds.map((tId, idx) => {
        const offsetMins = (m + Math.floor(idx / 2)) % 60;
        const offsetHours = h + Math.floor((m + Math.floor(idx / 2)) / 60);
        const timeStr = `${String(offsetHours).padStart(2, '0')}:${String(offsetMins).padStart(2, '0')}:${String((idx * 7) % 60).padStart(2, '0')}`;
        return { teacherId: tId, time: timeStr };
      });

      const result = await batchSync({ punches, date: attendanceDate || undefined, replace: true });
      const onLeaveCount = attendance.filter(teacher => teacher.status === 'ON_LEAVE').length;
      const absentCount = Math.max(0, teachers.length - selectedTeacherIds.length - onLeaveCount);
      const recorded = result.data?.recorded ?? punches.length;
      alert(`Success! Recorded ${recorded} PRESENT punches. ${absentCount} teacher(s) are absent and ${onLeaveCount} on approved leave. Main Dashboard is now synchronized.`);
      loadData();
    } catch (err) {
      alert('Batch sync failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  // Single Attendance Submission
  const handleMarkAttendance = async (e) => {
    e.preventDefault();
    if (!selectedTeacherId) return;

    try {
      setLoading(true);
      if (punchStatus === 'PRESENT') {
        await punchAttendance({
          deviceId: 'ADMIN_CONSOLE',
          teacherId: selectedTeacherId,
          date: attendanceDate || undefined,
          punchTime: punchTime,
          timestamp: new Date().toISOString(),
          punchType: 'CHECK_IN'
        });
        alert(`Recorded PRESENT for ${selectedTeacherId} at ${punchTime}`);
      } else if (punchStatus === 'ON_LEAVE') {
        await markLeave({
          teacherId: selectedTeacherId,
          reason: leaveReason
        });
        alert(`Marked ON LEAVE for ${selectedTeacherId}: ${leaveReason}`);
      } else {
        await markAbsent({
          teacherId: selectedTeacherId
        });
        alert(`Marked ABSENT for ${selectedTeacherId}. Punch cleared.`);
      }
      loadData();
    } catch (err) {
      alert('Error: ' + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  // Add New Teacher
  const handleAddTeacher = async (e) => {
    e.preventDefault();
    try {
      setLoading(true);
      await createTeacher({
        ...newTeacher,
        subjects: newTeacher.subjects.split(',').map(s => s.trim()),
        assignedClasses: newTeacher.assignedClasses.split(',').map(c => c.trim())
      });
      alert(`Teacher ${newTeacher.name} successfully created!`);
      setNewTeacher({
        id: '',
        name: '',
        department: 'Mathematics',
        subjects: 'Mathematics',
        designation: 'TGT',
        type: 'secondary',
        assignedClasses: '10A, 9A, 8A',
        contact: ''
      });
      loadData();
    } catch (err) {
      alert('Error creating teacher: ' + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  // Filtered teachers for custom batch list
  const departments = ['ALL', ...new Set(teachers.map(t => t.department))];
  const onLeaveTeacherIds = new Set(attendance.filter(teacher => teacher.status === 'ON_LEAVE').map(teacher => teacher.teacherId));
  const selectedPresentCount = Array.from(selectedForBatch).filter(id => !onLeaveTeacherIds.has(id)).length;
  const batchAbsentCount = Math.max(0, teachers.length - onLeaveTeacherIds.size - selectedPresentCount);
  const filteredBatchTeachers = teachers.filter(t => {
    const matchesSearch = t.name.toLowerCase().includes(batchSearch.toLowerCase()) ||
                          t.department.toLowerCase().includes(batchSearch.toLowerCase()) ||
                          t.id.toLowerCase().includes(batchSearch.toLowerCase());
    const matchesDept = batchDeptFilter === 'ALL' || t.department === batchDeptFilter;
    return matchesSearch && matchesDept;
  });

  if (!isUnlocked) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-4">
        <div className="w-full max-w-sm bg-white rounded-lg border border-slate-200 p-6 shadow-xs space-y-5">
          <div className="text-center space-y-1.5">
            <div className="w-10 h-10 rounded border border-slate-300 bg-slate-100 text-slate-700 mx-auto flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <h2 className="text-base font-semibold text-slate-900 tracking-tight">Administrative Console</h2>
            <p className="text-xs text-slate-500">
              Enter authorized administrator passcode to manage faculty punch simulation and roster settings
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Admin Passcode
              </label>
              <div className="relative">
                <Key className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Passcode..."
                  value={passwordInput}
                  onChange={e => {
                    setPasswordInput(e.target.value);
                    if (authError) setAuthError('');
                  }}
                  autoFocus
                  required
                  className="w-full pl-9 pr-9 py-2 rounded border border-slate-300 bg-white text-xs focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            {authError && (
              <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-rose-700 text-xs text-center font-medium">
                {authError}
              </div>
            )}

            <button
              type="submit"
              className="w-full py-2 bg-slate-900 hover:bg-slate-800 active:bg-slate-950 text-white font-semibold rounded text-xs shadow-xs transition"
            >
              Unlock Administrative Console
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="bg-white text-slate-900 rounded-2xl p-6 border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center font-bold">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            Attendance date
            <input type="date" value={attendanceDate} onChange={e => { setAttendanceDate(e.target.value); }} onBlur={loadData} className="rounded border border-slate-300 px-2 py-1 text-slate-800" />
          </label>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight">Administrative Control Console</h1>
              <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                Unlocked
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Custom batch punch simulation, manual overrides, and faculty enrollment
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Lock Console Button */}
          <button
            onClick={handleLogout}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold border border-rose-200 transition"
            title="Lock administrative console"
          >
            <LogOut className="w-3.5 h-3.5" />
            Lock Console
          </button>

          {/* Admin sections */}
          <div className="flex items-center bg-slate-50 p-1 rounded-xl border border-slate-200 flex-wrap gap-1">
          <button
            onClick={() => setActiveTab('batch')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'batch'
                ? 'bg-teal-700 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Custom Batch Punch
          </button>
          <button
            onClick={() => setActiveTab('single')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'single'
                ? 'bg-teal-700 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Single Teacher Mark
          </button>
          <button
            onClick={() => setActiveTab('newTeacher')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeTab === 'newTeacher'
                ? 'bg-teal-700 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Add New Faculty
          </button>
          <button
            onClick={() => setActiveTab('leave')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${activeTab === 'leave' ? 'bg-teal-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
          >
            Leave Registration
          </button>
        </div>
      </div>
    </div>

      {/* TAB 1: Custom Batch Punch Simulator */}
      {activeTab === 'batch' && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-700">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-500" />
                Custom Batch Biometric Punch Simulator
              </h2>
              <p className="text-xs text-slate-500">
                Select exactly which teachers punch in (Present) and which teachers stay unpunched (Absent)
              </p>
            </div>

            {/* Live Count Indicator */}
            <div className="flex items-center gap-3">
              <span className="text-xs px-3 py-1.5 rounded-lg font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                ✓ {selectedPresentCount} Present
              </span>
              <span className="text-xs px-3 py-1.5 rounded-lg font-bold bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800">
                ✕ {batchAbsentCount} Absent
              </span>
            </div>
          </div>

          {/* Quick Selection Toolbar */}
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleSelectAll}
                className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100"
              >
                Select All ({teachers.length})
              </button>
              <button
                type="button"
                onClick={handleDeselectAll}
                className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100"
              >
                Deselect All (0)
              </button>
              <button
                type="button"
                onClick={handlePresetDemo}
                className="px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/25"
                title="Sets up 29 Present, leaving Dr. Sharma (Physics) and Mr. Kumar (Maths) absent"
              >
                ★ Preset: Leave T001 & T011 Absent
              </button>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                <Clock className="w-3.5 h-3.5" />
                <span>Base Time:</span>
                <input
                  type="time"
                  value={baseTime}
                  onChange={e => setBaseTime(e.target.value)}
                  className="px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 font-mono text-xs"
                />
              </div>

              <button
                onClick={handleExecuteCustomBatch}
                disabled={loading}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold rounded-xl shadow-md transition flex items-center gap-1.5"
              >
                <Zap className="w-3.5 h-3.5 text-amber-300" />
                Send Batch Punches ({selectedForBatch.size})
              </button>
            </div>
          </div>

          {/* Search & Dept Filters */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
              <input
                type="text"
                placeholder="Search faculty by name, department, or ID..."
                value={batchSearch}
                onChange={e => setBatchSearch(e.target.value)}
                className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <select
              value={batchDeptFilter}
              onChange={e => setBatchDeptFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              {departments.map(d => (
                <option key={d} value={d}>{d === 'ALL' ? 'All Departments' : d}</option>
              ))}
            </select>
          </div>

          {/* Interactive Checklist Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[500px] overflow-y-auto pr-1">
            {filteredBatchTeachers.map(t => {
              const isChecked = selectedForBatch.has(t.id);
              const teacherAttendance = attendance.find(teacher => teacher.teacherId === t.id);
              const isLockedOnLeave = teacherAttendance?.status === 'ON_LEAVE';
              return (
                <div
                  key={t.id}
                  onClick={() => { if (!isLockedOnLeave) toggleTeacher(t.id); }}
                  aria-disabled={isLockedOnLeave}
                  title={isLockedOnLeave ? 'Registered leave locks this teacher out of batch attendance.' : undefined}
                  className={`p-3 rounded-xl border transition flex items-center justify-between select-none ${isLockedOnLeave ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'} ${
                    isChecked
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800'
                      : 'bg-rose-50/70 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900/60 opacity-80'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isChecked ? (
                      <CheckSquare className="w-5 h-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                    ) : (
                      <Square className="w-5 h-5 text-rose-400 dark:text-rose-600 flex-shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="font-bold text-xs text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                        <span className="truncate">{t.name}</span>
                        {t.isClassTeacher && (
                          <span className="flex-shrink-0 text-[9px] font-extrabold px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/40">
                            CT: {t.classTeacherOf}
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {t.id} • {t.department} ({t.designation || 'Faculty'})
                      </p>
                    </div>
                  </div>

                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                    isChecked
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200'
                      : 'bg-rose-100 text-rose-800 dark:bg-rose-900 dark:text-rose-200'
                  }`}>
                    {isLockedOnLeave
                      ? 'ON LEAVE'
                      : isChecked ? 'PRESENT' : 'ABSENT'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: Single Manual Punch */}
      {activeTab === 'single' && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm max-w-xl mx-auto">
          <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1 flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-indigo-600" />
            Individual Teacher Attendance Punch
          </h2>
          <p className="text-xs text-slate-500 mb-5">
            Manually sign in a specific teacher, mark approved leave, or log an unexcused absence
          </p>

          <form onSubmit={handleMarkAttendance} className="space-y-4 text-sm">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Select Faculty Member
              </label>
              <select
                value={selectedTeacherId}
                onChange={e => setSelectedTeacherId(e.target.value)}
                className="w-full py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm focus:ring-2 focus:ring-indigo-500"
              >
                {teachers.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.id} — {t.name} ({t.department}){t.isClassTeacher ? ` [★ CT: ${t.classTeacherOf}]` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Attendance Status
              </label>
              <div className="grid grid-cols-3 gap-2">
                {['PRESENT', 'ABSENT', 'ON_LEAVE'].map(st => (
                  <button
                    type="button"
                    key={st}
                    onClick={() => setPunchStatus(st)}
                    className={`py-2 text-xs font-bold rounded-xl border transition ${
                      punchStatus === st
                        ? st === 'PRESENT'
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                          : st === 'ABSENT'
                          ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                          : 'bg-amber-600 text-white border-amber-600 shadow-sm'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {st.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>

            {punchStatus === 'PRESENT' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Punch In Timestamp (HH:MM)
                </label>
                <input
                  type="time"
                  value={punchTime}
                  onChange={e => setPunchTime(e.target.value)}
                  className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                />
              </div>
            )}

            {punchStatus === 'ON_LEAVE' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Reason for Leave
                </label>
                <input
                  type="text"
                  value={leaveReason}
                  onChange={e => setLeaveReason(e.target.value)}
                  placeholder="e.g. Medical Leave, Official Duty, Planned"
                  className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold text-sm shadow-md transition"
            >
              Save Attendance Record
            </button>
          </form>
        </div>
      )}

      {/* TAB 3: Add New Faculty Member */}
      {activeTab === 'newTeacher' && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm">
          <div className="mb-5">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-indigo-600" />
              Enroll New Faculty Member
            </h2>
            <p className="text-xs text-slate-500">
              Add a new teacher to the master roster with department specialization and class assignments
            </p>
          </div>

          <form onSubmit={handleAddTeacher} className="space-y-4 text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Dr. Smita Sengupta"
                  value={newTeacher.name}
                  onChange={e => setNewTeacher({ ...newTeacher, name: e.target.value })}
                  className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Teacher ID (Optional - auto-generated if blank)
                </label>
                <input
                  type="text"
                  placeholder="e.g. T033"
                  value={newTeacher.id}
                  onChange={e => setNewTeacher({ ...newTeacher, id: e.target.value })}
                  className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Department
                </label>
                <select
                  value={newTeacher.department}
                  onChange={e => setNewTeacher({ ...newTeacher, department: e.target.value })}
                  className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                >
                  <option value="Physics">Physics</option>
                  <option value="Chemistry">Chemistry</option>
                  <option value="Mathematics">Mathematics</option>
                  <option value="Biology">Biology</option>
                  <option value="Science">Science (General)</option>
                  <option value="English">English</option>
                  <option value="Hindi">Hindi</option>
                  <option value="Social Science">Social Science (SST)</option>
                  <option value="Languages">Languages (Sanskrit / French)</option>
                  <option value="Technology">Technology & Coding</option>
                  <option value="Activity">Physical Education / Activity</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Subjects (Comma-separated)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Physics, Applied Physics"
                  value={newTeacher.subjects}
                  onChange={e => setNewTeacher({ ...newTeacher, subjects: e.target.value })}
                  className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Designation
                </label>
                <select
                  value={newTeacher.designation}
                  onChange={e => setNewTeacher({ ...newTeacher, designation: e.target.value })}
                  className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                >
                  <option value="PGT">PGT (Post Graduate Teacher - Classes 11 & 12)</option>
                  <option value="TGT">TGT (Trained Graduate Teacher - Classes 8, 9, 10)</option>
                  <option value="Specialist">Specialist / Lab Instructor / PET</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Assigned Classes (Comma-separated)
                </label>
                <input
                  type="text"
                  placeholder="e.g. 12A, 11C"
                  value={newTeacher.assignedClasses}
                  onChange={e => setNewTeacher({ ...newTeacher, assignedClasses: e.target.value })}
                  className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
                />
              </div>
            </div>

            <div className="pt-4 flex justify-end">
              <button
                type="submit"
                disabled={loading}
                className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-xl text-sm shadow-md transition"
              >
                Enroll Faculty Member
              </button>
            </div>
          </form>
        </div>
      )}

      {activeTab === 'leave' && (() => {
        const selectedTeacher = teachers.find(teacher => teacher.id === selectedTeacherId);
        return (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-5">
            <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm">
              <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1 flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-amber-600" /> Register Approved Leave
              </h2>
              <p className="text-xs text-slate-500 mb-5">Leave applies inclusively to every date selected and is recorded as On Leave, separately from Absent.</p>
              <form onSubmit={handleRegisterLeave} className="space-y-4 text-sm">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Select Faculty Member</label>
                  <select required value={selectedTeacherId} onChange={e => setSelectedTeacherId(e.target.value)} className="w-full py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm">
                    {teachers.map(teacher => <option key={teacher.id} value={teacher.id}>{teacher.name} ({teacher.id})</option>)}
                  </select>
                </div>

                {selectedTeacher && (
                  <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900 p-3 text-xs">
                    <div><span className="text-slate-500">Department</span><p className="font-semibold text-slate-800 dark:text-slate-200">{selectedTeacher.department}</p></div>
                    <div><span className="text-slate-500">Designation</span><p className="font-semibold text-slate-800 dark:text-slate-200">{selectedTeacher.designation || 'Faculty'}</p></div>
                    <div><span className="text-slate-500">Subject</span><p className="font-semibold text-slate-800 dark:text-slate-200">{(selectedTeacher.subjects || [selectedTeacher.department]).join(', ')}</p></div>
                    <div><span className="text-slate-500">Classes</span><p className="font-semibold text-slate-800 dark:text-slate-200">{(selectedTeacher.assignedClasses || []).join(', ') || '—'}</p></div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div><label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">From</label><input required type="date" value={leaveStartDate} onChange={e => setLeaveStartDate(e.target.value)} className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm" /></div>
                  <div><label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Through</label><input required type="date" min={leaveStartDate || undefined} value={leaveEndDate} onChange={e => setLeaveEndDate(e.target.value)} className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm" /></div>
                </div>

                <div><label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Leave reason (optional)</label><input type="text" value={leaveReason} onChange={e => setLeaveReason(e.target.value)} placeholder="e.g. Medical leave, approved personal leave" className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm" /></div>
                <button type="submit" disabled={loading || !selectedTeacherId} className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-xl font-semibold text-sm shadow-md transition">Save Leave Registration</button>
              </form>
            </div>

            <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 shadow-sm">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">Registered Leave</h3>
              <div className="space-y-2 max-h-[520px] overflow-y-auto">
                {leaveRegistrations.length === 0 ? <p className="text-xs text-slate-500">No leave ranges have been registered.</p> : leaveRegistrations.slice().reverse().map(leave => (
                  <div key={leave.id} className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/20 p-3 text-xs">
                    <div className="flex justify-between items-start gap-3"><span className="font-semibold text-slate-900 dark:text-white">{leave.teacherName}</span><span className="text-amber-800 dark:text-amber-300 font-medium text-right">{leave.startDate} – {leave.endDate}</span></div>
                    <p className="text-slate-600 dark:text-slate-400 mt-1">{leave.department} · {leave.designation} · {(leave.subjects || []).join(', ')}</p>
                    <p className="text-slate-500 mt-1">{leave.reason}</p>
                    <button type="button" onClick={() => handleRemoveLeave(leave)} disabled={loading} className="mt-2 inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">
                      <Trash2 className="w-3.5 h-3.5" /> Remove from Leave
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
