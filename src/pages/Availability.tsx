import CheckAvailability from '../components/CheckAvailability'

const Availability = () => (
  <div className="min-h-[70vh] bg-resort-bg">
    <div className="px-4 pt-8 text-center sm:pt-12">
      <p className="text-[11px] uppercase tracking-[0.18em] text-stone-500">Stay</p>
      <h1 className="mt-2 font-serif text-3xl text-resort-heading sm:text-4xl">
        Check room availability
      </h1>
      <p className="mx-auto mt-3 max-w-xl text-sm text-stone-600 sm:text-base">
        See which rooms are free for your dates, adjust the selection, and continue to book.
      </p>
    </div>
    <CheckAvailability layout="page" />
  </div>
)

export default Availability
