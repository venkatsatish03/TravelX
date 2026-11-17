import { ITravelerRepository } from '../interfaces/traveler-repository.interface.js';
import { ITripRepository } from '../interfaces/trip-repository.interface.js';
import { IPreferenceRepository } from '../interfaces/preference-repository.interface.js';
import { IDestinationRepository } from '../interfaces/destination-repository.interface.js';
import { IPlaceRepository } from '../interfaces/place-repository.interface.js';
import { IItineraryRepository } from '../interfaces/itinerary-repository.interface.js';
import { IBookingRepository } from '../interfaces/booking-repository.interface.js';
import { IBudgetRepository } from '../interfaces/budget-repository.interface.js';
import { IExpenseRepository } from '../interfaces/expense-repository.interface.js';
import { ILocalGuideRepository } from '../interfaces/local-guide-repository.interface.js';
import { IFeedbackRepository } from '../interfaces/feedback-repository.interface.js';
import { ILearningRepository } from '../interfaces/learning-repository.interface.js';
import { IMemoryRepository } from '../interfaces/memory-repository.interface.js';
import { IRsiEvaluationRepository } from '../interfaces/rsi-evaluation-repository.interface.js';

import { jsonTravelerRepository } from '../json/json-traveler.repository.js';
import { jsonTripRepository } from '../json/json-trip.repository.js';
import { jsonPreferenceRepository } from '../json/json-preference.repository.js';
import { jsonDestinationRepository } from '../json/json-destination.repository.js';
import { jsonPlaceRepository } from '../json/json-place.repository.js';
import { jsonItineraryRepository } from '../json/json-itinerary.repository.js';
import { jsonBookingRepository } from '../json/json-booking.repository.js';
import { jsonBudgetRepository } from '../json/json-budget.repository.js';
import { jsonExpenseRepository } from '../json/json-expense.repository.js';
import { jsonLocalGuideRepository } from '../json/json-local-guide.repository.js';
import { jsonFeedbackRepository } from '../json/json-feedback.repository.js';
import { jsonLearningRepository } from '../json/json-learning.repository.js';
import { jsonMemoryRepository } from '../json/json-memory.repository.js';
import { jsonRsiEvaluationRepository } from '../json/json-rsi-evaluation.repository.js';
import { JsonBaseRepository } from '../json/json-base.repository.js';

export interface RepositoryRegistry {
  travelerRepository: ITravelerRepository;
  tripRepository: ITripRepository;
  preferenceRepository: IPreferenceRepository;
  destinationRepository: IDestinationRepository;
  placeRepository: IPlaceRepository;
  itineraryRepository: IItineraryRepository;
  bookingRepository: IBookingRepository;
  budgetRepository: IBudgetRepository;
  expenseRepository: IExpenseRepository;
  localGuideRepository: ILocalGuideRepository;
  feedbackRepository: IFeedbackRepository;
  learningRepository: ILearningRepository;
  memoryRepository: IMemoryRepository;
  rsiEvaluationRepository: IRsiEvaluationRepository;
}

export class RepositoryContainer {
  private repositories: RepositoryRegistry;

  constructor(customOverrides?: Partial<RepositoryRegistry>) {
    this.repositories = {
      travelerRepository: customOverrides?.travelerRepository ?? jsonTravelerRepository,
      tripRepository: customOverrides?.tripRepository ?? jsonTripRepository,
      preferenceRepository: customOverrides?.preferenceRepository ?? jsonPreferenceRepository,
      destinationRepository: customOverrides?.destinationRepository ?? jsonDestinationRepository,
      placeRepository: customOverrides?.placeRepository ?? jsonPlaceRepository,
      itineraryRepository: customOverrides?.itineraryRepository ?? jsonItineraryRepository,
      bookingRepository: customOverrides?.bookingRepository ?? jsonBookingRepository,
      budgetRepository: customOverrides?.budgetRepository ?? jsonBudgetRepository,
      expenseRepository: customOverrides?.expenseRepository ?? jsonExpenseRepository,
      localGuideRepository: customOverrides?.localGuideRepository ?? jsonLocalGuideRepository,
      feedbackRepository: customOverrides?.feedbackRepository ?? jsonFeedbackRepository,
      learningRepository: customOverrides?.learningRepository ?? jsonLearningRepository,
      memoryRepository: customOverrides?.memoryRepository ?? jsonMemoryRepository,
      rsiEvaluationRepository: customOverrides?.rsiEvaluationRepository ?? jsonRsiEvaluationRepository
    };
  }

  // Getters for standard repositories
  public get travelerRepository(): ITravelerRepository { return this.repositories.travelerRepository; }
  public get tripRepository(): ITripRepository { return this.repositories.tripRepository; }
  public get preferenceRepository(): IPreferenceRepository { return this.repositories.preferenceRepository; }
  public get destinationRepository(): IDestinationRepository { return this.repositories.destinationRepository; }
  public get placeRepository(): IPlaceRepository { return this.repositories.placeRepository; }
  public get itineraryRepository(): IItineraryRepository { return this.repositories.itineraryRepository; }
  public get bookingRepository(): IBookingRepository { return this.repositories.bookingRepository; }
  public get budgetRepository(): IBudgetRepository { return this.repositories.budgetRepository; }
  public get expenseRepository(): IExpenseRepository { return this.repositories.expenseRepository; }
  public get localGuideRepository(): ILocalGuideRepository { return this.repositories.localGuideRepository; }
  public get feedbackRepository(): IFeedbackRepository { return this.repositories.feedbackRepository; }
  public get learningRepository(): ILearningRepository { return this.repositories.learningRepository; }
  public get memoryRepository(): IMemoryRepository { return this.repositories.memoryRepository; }
  public get rsiEvaluationRepository(): IRsiEvaluationRepository { return this.repositories.rsiEvaluationRepository; }

  /**
   * Overrides / injects a custom repository implementation.
   * Useful when plugging future MongoDB implementations or test doubles.
   */
  public register<K extends keyof RepositoryRegistry>(key: K, implementation: RepositoryRegistry[K]): void {
    this.repositories[key] = implementation;
  }

  /**
   * Resets all JSON repositories back to initial fixture state.
   */
  public resetAll(): void {
    for (const repo of Object.values(this.repositories)) {
      if (repo instanceof JsonBaseRepository) {
        repo.reset();
      }
    }
  }
}

export const repositoryContainer = new RepositoryContainer();

