'use strict';

window.Project650Insights = (() => {
  const m = window.Project650Model;
  const milestones = [400, 450, 500, 550, 600, 625, 650];
  const dateAt = date => {
    const [year, month, day] = date.split('-').map(Number);
    return Date.UTC(year, month - 1, day);
  };
  function today(now = new Date()) {
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(value => String(value).padStart(2, '0')).join('-');
  }
  const daysUntil = (date, now = new Date()) => (dateAt(date) - dateAt(today(now))) / 86400000;
  const rankPercent = exam => exam ? m.rate(exam.gradeRank, exam.gradeSize) : null;
  function semesterStart(now = new Date()) {
    const month = now.getMonth() + 1, year = now.getFullYear();
    if (month >= 9) return `${year}-09-01`;
    return month >= 2 ? `${year}-02-01` : `${year - 1}-09-01`;
  }
  function growth(data) {
    const verified = m.sorted(data.exams.filter(exam => !exam.sample && exam.trust === 'verified'));
    const eligible = (exam, subject) => m.standardSubject(exam,subject) && (!subject.graded || m.assignedUsed(exam,subject));
    const complete = verified.filter(exam => m.subjects.every(s=>eligible(exam,s)) && m.total(exam) !== null);
    const peak = complete.reduce((best, exam) => !best || m.total(exam) > m.total(best) ? exam : best, null);
    let improvement = null;
    for (let i = 1; i < complete.length; i += 1) {
      const before = complete[i - 1], exam = complete[i];
      const change = m.round(m.total(exam) - m.total(before));
      if (change > 0 && (!improvement || change > improvement.change)) improvement = { exam, before, change };
    }
    const bestRank = verified.reduce((best, exam) => {
      const rate = rankPercent(exam);
      return rate !== null && (!best || rate < rankPercent(best)) ? exam : best;
    }, null);
    const subjectHighs = m.subjects.map(subject => {
      const valid = verified.filter(e => eligible(e, subject) && m.score(e, subject) !== null);
      return { subject, exam: valid.reduce((best, exam) => !best || m.score(exam, subject) > m.score(best, subject) ? exam : best, null) };
    });
    const totalBadges = [...new Set([...milestones, data.settings.goal])].sort((a,b) => a-b).map(value => ({ label: `总分 ${value} 分`, exam: complete.find(exam => m.total(exam) >= value) }));
    const subjectBadges = data.plan.milestones.map(goal => {
      const subject = m.subjects.find(s => s.id === goal.subject);
      return { label: `${subject.label} ${goal.score} 分`, exam: verified.find(exam => eligible(exam, subject) && m.score(exam, subject) !== null && m.score(exam, subject) >= goal.score) };
    });
    const badges = [...totalBadges, ...subjectBadges];
    const earned = badges.filter(badge => badge.exam).sort((a,b) => b.exam.date.localeCompare(a.exam.date) || b.exam.createdAt - a.exam.createdAt || b.exam.id.localeCompare(a.exam.id));
    return { peak, improvement, bestRank, subjectHighs, verified, badges, earned };
  }
  return { today, daysUntil, semesterStart, rankPercent, growth };
})();
